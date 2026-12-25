#!/usr/bin/env python3
"""Tiny account server for the gym-food-tracker. Standard library only (Python 3.9+), SQLite storage.

  python3 server/server.py adduser NAME      create a user (asks for a temporary password; they must choose their own at first sign-in)
  python3 server/server.py passwd NAME       change a password (signs that user out everywhere)
  python3 server/server.py deluser NAME      delete a user and their sessions (never the last admin)
  python3 server/server.py makeadmin NAME    give a user admin rights
  python3 server/server.py makecoach NAME    list a user in the clients' "pick a coach" dropdown (rmcoach removes)
  python3 server/server.py rmadmin NAME      take admin rights away (never from the last admin)
  python3 server/server.py forcechange NAME  make a user choose a new password at their next sign-in
  python3 server/server.py backup            copy the database and every photo to BACKUP_DIR (run nightly by tracker-backup.timer)
  python3 server/server.py users             list users (A = admin)
  python3 server/server.py serve             run the server (default)

A user can share their data with another user (a coach) in the app: read-only, revocable, never photos (see COACH_TABLES).
People can create their own account in the app. A taken name is refused with a note to contact the admin.
On first start, if there is no admin, one called "admin" is created with a random password, printed once.
It also serves the built app (../dist) so the app and the API share one origin.

Environment: HOST (0.0.0.0), PORT (8787), DB (server/data/app.db), STATIC (dist), CORS_ORIGIN (unset = none),
PHOTO_DIR (server/data/photos), PHOTO_QUOTA_MB (500 per account), BACKUP_DIR (server/data/backups),
SIGNUP (1; set 0 to close sign-up; admins can still add users in the app), ADMIN_PRIVATE_ONLY (1; admin accounts cannot sign in or be used through the public Funnel; 0 turns this off), ADMIN_CONTACT (text shown when a name is taken), ADMIN_PASSWORD (first-run admin password).
"""
import getpass
import gzip
import datetime
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import shutil
import smtplib
import ssl
import sqlite3
import sys
import threading
import time
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
HOST = os.environ.get('HOST', '0.0.0.0')
PORT = int(os.environ.get('PORT', '8787'))
DB_PATH = Path(os.environ.get('DB', ROOT / 'data' / 'app.db'))
STATIC = Path(os.environ.get('STATIC', ROOT.parent / 'dist')).resolve()
CORS_ORIGIN = os.environ.get('CORS_ORIGIN', '')
SIGNUP = os.environ.get('SIGNUP', '1') != '0'
ADMIN_PRIVATE_ONLY = os.environ.get('ADMIN_PRIVATE_ONLY', '1') != '0'  # admin accounts cannot be used through the public Tailscale Funnel
ADMIN_CONTACT = os.environ.get('ADMIN_CONTACT', 'the admin of this server')
SMTP_HOST, SMTP_PORT = os.environ.get('SMTP_HOST', 'smtp.gmail.com'), int(os.environ.get('SMTP_PORT', '465'))
SMTP_USER, SMTP_PASSWORD = os.environ.get('SMTP_USER', ''), os.environ.get('SMTP_PASSWORD', '')
MAIL_FROM = os.environ.get('MAIL_FROM', SMTP_USER)
APP_URL = os.environ.get('APP_URL', '')  # the address people open the app at, put in the welcome email

# Tables the app syncs (src/lib/sync.ts). A photo's record (date, pose) syncs like the rest; its image is a file, see /api/photo.
SYNC_TABLES = {'customExercises', 'routines', 'customFoods', 'workouts', 'foodLog', 'bodyWeight', 'measurements', 'activity', 'water',
               'settings', 'profile', 'goals', 'events', 'pain', 'memories', 'reports', 'kv', 'supplements', 'sleep', 'photos'}
PHOTO_DIR = Path(os.environ.get('PHOTO_DIR', DB_PATH.parent / 'photos'))
MAX_PHOTO = 10 * 1024 * 1024  # the app saves about 0.3 MB per photo (1440 px JPEG)
BACKUP_DIR = Path(os.environ.get('BACKUP_DIR', DB_PATH.parent / 'backups'))
PHOTO_QUOTA = int(os.environ.get('PHOTO_QUOTA_MB', '500')) * 1024 * 1024  # per account
PENDING_OK = ('/api/visitors', '/api/hit', '/api/health', '/api/me', '/api/password', '/api/logout', '/api/login', '/api/register')
PHOTO_RE = re.compile(r'^/api/photo/([A-Za-z0-9_-]{1,64})$')
# What a client who shares with a coach lets that coach read (never photos, notes to self, pain, memories or reports).
COACH_TABLES = {'workouts', 'foodLog', 'bodyWeight', 'measurements', 'activity', 'water', 'settings', 'profile', 'routines', 'customExercises', 'goals'}
MAX_SHARES = 20  # people one account can share with
# What a coach who was given "manage" may set on a client's account, and the range each value must stay in. Everything else is refused.
TARGET_KEYS = ('kcal', 'p', 'c', 'f', 'waterGoal', 'stepGoal')
LIMITS = {'kcal': (800, 6000), 'p': (0, 500), 'c': (0, 1000), 'f': (0, 400), 'waterGoal': (500, 10000), 'stepGoal': (0, 60000)}
GOALS = {'hypertrophy', 'strength_hypertrophy', 'strength', 'fat_loss', 'recomposition', 'general_fitness'}
LABEL = {'kcal': 'Calories', 'p': 'Protein', 'c': 'Carbs', 'f': 'Fat', 'waterGoal': 'Water', 'stepGoal': 'Steps', 'goal': 'Goal', 'goalKg': 'Weight goal', 'goalDate': 'Weight goal date'}
DEFAULT_SETTINGS = {'id': 1, 'kcal': 2400, 'p': 150, 'c': 280, 'f': 70, 'waterGoal': 3000, 'stepGoal': 8000}  # the app's own defaults (src/lib/db.ts)
WEIGHT_GOAL_UID = 'goal:coach-weight'  # the one body-weight goal a coach sets; setting it again edits this record
DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
MAX_LOG = 200
MAX_SYNC_BODY = 25 * 1024 * 1024
MAX_RECORD = 1024 * 1024
SYNC_PAGE, SYNC_PAGE_BYTES, SYNC_MAX_CHANGES = 300, 3 * 1024 * 1024, 1000
FUTURE_SLACK_MS = 120 * 1000  # an edit time further ahead than this is clamped (a wrong device clock)

SESSION_DAYS = 30
MIN_PASSWORD = 8
MAX_BODY = 16 * 1024
MAX_FAILS, FAIL_WINDOW = 5, 15 * 60  # 5 wrong passwords per 15 minutes per address and name
SEEN_EVERY = 300  # seconds between writes of a person's last-seen time
MAX_HITS = 120  # visit pings an hour per address
HIT_EVENTS = ('visit', 'guest', 'contact')
MAX_SIGNUPS, SIGNUP_WINDOW = 10, 3600  # sign-up attempts per hour per address
SCRYPT = dict(n=2 ** 14, r=8, p=1, dklen=32)


# ───────── storage ─────────
def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript("""
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        pw_salt BLOB NOT NULL,
        pw_hash BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS records (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        uid TEXT NOT NULL,
        tbl TEXT NOT NULL,
        data TEXT,
        updated_at INTEGER NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        seq INTEGER NOT NULL,
        PRIMARY KEY (user_id, uid)
      );
      CREATE INDEX IF NOT EXISTS records_seq ON records(user_id, seq);
      CREATE TABLE IF NOT EXISTS shares (
        client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (client_id, coach_id)
      );
      CREATE INDEX IF NOT EXISTS shares_coach ON shares(coach_id);
      CREATE TABLE IF NOT EXISTS changes (
        id INTEGER PRIMARY KEY,
        client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        at INTEGER NOT NULL,
        by_user TEXT NOT NULL,
        kind TEXT NOT NULL,
        summary TEXT NOT NULL,
        old_vals TEXT NOT NULL,
        new_vals TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        revert_of INTEGER,
        reverted_by TEXT,
        reverted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS changes_client ON changes(client_id, id);
      CREATE TABLE IF NOT EXISTS hits (
        day TEXT NOT NULL, vid TEXT NOT NULL, event TEXT NOT NULL,
        tz TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '', src TEXT NOT NULL DEFAULT '',
        standalone INTEGER NOT NULL DEFAULT 0, ig INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, vid, event)
      );
    """)
    cols = {r['name'] for r in db.execute('PRAGMA table_info(users)')}
    if 'is_admin' not in cols:
        db.execute('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0')
    if 'is_coach' not in cols:  # 1 = listed in the clients' "pick a coach" dropdown. Set on the Pi (makecoach); it does not stop anyone else being shared with by name.
        db.execute('ALTER TABLE users ADD COLUMN is_coach INTEGER NOT NULL DEFAULT 0')
    if 'last_login' not in cols:
        db.execute('ALTER TABLE users ADD COLUMN last_login INTEGER')
    if 'last_seen' not in cols:  # the last time a signed-in request came from them (sign-in alone misses people who stay signed in for weeks)
        db.execute('ALTER TABLE users ADD COLUMN last_seen INTEGER')
    if 'must_change' not in cols:  # 1 = an admin made this account with a temporary password: only /api/password works until they choose their own
        db.execute('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0')
    if 'level' not in {r['name'] for r in db.execute('PRAGMA table_info(shares)')}:  # 'view': read only. 'manage': the coach also sets goals and targets.
        db.execute("ALTER TABLE shares ADD COLUMN level TEXT NOT NULL DEFAULT 'view'")
    db.commit()
    return db


# ───────── passwords and tokens ─────────
def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    return salt, hashlib.scrypt(password.encode(), salt=salt, **SCRYPT)


_DUMMY = hash_password('not a real password')  # so an unknown name costs the same time as a wrong password


def check_password(row, password):
    salt, want = (row['pw_salt'], row['pw_hash']) if row else _DUMMY
    _, got = hash_password(password, salt)
    return hmac.compare_digest(got, want) and row is not None


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


EMAIL_RE = re.compile(r'^[^@\s]+@[^@\s]+\.[^@\s]+$')


def mail_ready():
    return bool(SMTP_USER and SMTP_PASSWORD)


def send_mail(to, subject, body):
    """One plain-text email through the configured SMTP account (SSL, port 465 by default). Raises if it cannot be sent."""
    msg = EmailMessage()
    msg['From'], msg['To'], msg['Subject'] = MAIL_FROM, to, subject
    msg.set_content(body)
    with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15, context=ssl.create_default_context()) as s:
        s.login(SMTP_USER, SMTP_PASSWORD)
        s.send_message(msg)


def clean_name(name):
    """A username: letters, digits, dot, dash, underscore, or an email address (one @, a dot after it, + allowed). Lower case, so an email is the same however it is typed."""
    name = (name or '').strip().lower()
    if not 1 <= len(name) <= 64 or not all(c.isalnum() or c in '._-@+' for c in name):
        return None
    if '@' in name:
        return name if EMAIL_RE.match(name) else None
    return None if '+' in name else name


# ───────── login throttle ─────────
_fails, _lock = {}, threading.Lock()


def throttled(key, limit=MAX_FAILS, window=FAIL_WINDOW):
    now = time.time()
    with _lock:
        recent = [t for t in _fails.get(key, []) if now - t < window]
        _fails[key] = recent
        return len(recent) >= limit


def record_fail(key):
    with _lock:
        _fails.setdefault(key, []).append(time.time())


def clear_fails(key):
    with _lock:
        _fails.pop(key, None)


# ───────── http ─────────
class Handler(BaseHTTPRequestHandler):
    server_version = 'tracker'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (self.address_string(), fmt % args))

    # -- helpers
    def _headers(self, status, ctype, length, extra=None):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(length))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        if self.close_connection:
            self.send_header('Connection', 'close')
        if CORS_ORIGIN:
            self.send_header('Access-Control-Allow-Origin', CORS_ORIGIN)
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
            self.send_header('Vary', 'Origin')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def _json(self, status, obj, extra=None):
        body = json.dumps(obj).encode()
        self._headers(status, 'application/json', len(body), {'Cache-Control': 'no-store', **(extra or {})})
        if self.command != 'HEAD':
            self.wfile.write(body)

    def _body(self, limit=MAX_BODY):
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = -1
        if n < 0 or n > limit:
            self.close_connection = True  # the body is not read, so this connection cannot be reused
            return None
        try:
            data = json.loads(self.rfile.read(n) or b'{}')
        except ValueError:
            return None
        return data if isinstance(data, dict) else None

    def _public(self):
        """True when this request came in through the public Tailscale Funnel. Funnel adds this header to every request it forwards (a visitor cannot remove it); the Pi's own address and the tailnet do not have it."""
        return self.client_address[0] in ('127.0.0.1', '::1') and 'Tailscale-Funnel-Request' in self.headers

    def _peer(self):
        """Who is asking, for the wrong-password limit: behind Funnel every request comes from 127.0.0.1, so use the visitor address Funnel sets (it replaces anything the visitor sent)."""
        if self._public():
            fwd = self.headers.get('X-Forwarded-For', '').split(',')[-1].strip()
            if fwd:
                return fwd
        return self.client_address[0]

    def _user(self, db):
        auth = self.headers.get('Authorization', '')
        if not auth.startswith('Bearer '):
            return None
        row = db.execute(
            'SELECT u.id, u.username, u.is_admin, u.must_change, u.created_at, u.last_seen, s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id '
            'WHERE s.token_hash = ? AND s.expires_at > ?', (token_hash(auth[7:].strip()), int(time.time()))).fetchone()
        if row and row['is_admin'] and ADMIN_PRIVATE_ONLY and self._public():
            return None  # an admin's session is no use from the public address
        if row and time.time() - (row['last_seen'] or 0) > SEEN_EVERY:
            db.execute('UPDATE users SET last_seen = ? WHERE id = ?', (int(time.time()), row['id']))  # at most one write per person every few minutes
            db.commit()
        return row

    def _pending(self, path):
        """Someone who must still choose their own password can do nothing else until they have. True if this request was refused for that."""
        if not path.startswith('/api/') or path in PENDING_OK or not self.headers.get('Authorization', '').startswith('Bearer '):
            return False
        db = connect()
        try:
            u = self._user(db)
        finally:
            db.close()
        if not (u and u['must_change']):
            return False
        self.close_connection = True  # a body that was not read cannot be reused
        self._json(403, {'error': 'Choose your own password first.', 'mustChange': True})
        return True

    # -- verbs
    def do_OPTIONS(self):
        self._headers(204, 'text/plain', 0)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/api/health':
            return self._json(200, {'ok': True, 'signup': SIGNUP})  # the sign-in screen hides "Create account" when it is closed
        if path == '/api/visitors':  # public on purpose: one number, shown on the welcome screen
            db = connect()
            try:
                return self._json(200, {'visitors': db.execute("SELECT COUNT(DISTINCT vid) FROM hits WHERE event = 'visit'").fetchone()[0]})
            finally:
                db.close()
        if self._pending(path):
            return
        if path in ('/api/shares', '/api/coaches', '/api/coach/data', '/api/changes'):
            return self._coach_get(path)
        if path in ('/api/me', '/api/admin/users', '/api/admin/stats'):
            db = connect()
            try:
                u = self._user(db)
                if not u:
                    return self._json(401, {'error': 'Not signed in.'})
                if path == '/api/me':
                    return self._json(200, {'username': u['username'], 'isAdmin': bool(u['is_admin']), 'mustChange': bool(u['must_change']), 'id': u['id'], 'createdAt': u['created_at']})
                if not u['is_admin']:
                    return self._json(403, {'error': 'Admins only.'})
                if path == '/api/admin/stats':
                    return self._json(200, visit_stats(db))
                now = int(time.time())
                rows = db.execute(
                    'SELECT u.username, u.is_admin, u.is_coach, u.must_change, u.created_at, u.last_login, u.last_seen, '
                    '(SELECT MAX(updated_at) FROM records r WHERE r.user_id = u.id AND r.updated_at > 1000000000) AS last_edit, '
                    '(SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS sessions '
                    'FROM users u ORDER BY u.id', (now,)).fetchall()
                return self._json(200, {'mail': mail_ready(), 'users': [
                    {'username': r['username'], 'isAdmin': bool(r['is_admin']), 'isCoach': bool(r['is_coach']), 'mustChange': bool(r['must_change']), 'createdAt': r['created_at'], 'lastLogin': r['last_login'], 'lastSeen': r['last_seen'], 'lastLogged': (r['last_edit'] // 1000 if r['last_edit'] and r['last_edit'] > 10 ** 11 else r['last_edit']), 'sessions': r['sessions']}
                    for r in rows]})
            finally:
                db.close()
        m = PHOTO_RE.match(path)
        if m:
            return self._photo_get(m.group(1))
        if path.startswith('/api/'):
            return self._json(404, {'error': 'Not found.'})
        self._static(path)

    def do_PUT(self):
        if self._pending(urlsplit(self.path).path):
            return
        m = PHOTO_RE.match(urlsplit(self.path).path)
        if not m:
            self.close_connection = True
            return self._json(404, {'error': 'Not found.'})
        self._photo_put(m.group(1))

    def _photo_get(self, name):
        db = connect()
        try:
            u = self._user(db)
        finally:
            db.close()
        if not u:
            return self._json(401, {'error': 'Not signed in.'})
        f = PHOTO_DIR / str(u['id']) / name
        if not f.is_file():
            return self._json(404, {'error': 'No such photo.'})
        data = f.read_bytes()
        self._headers(200, 'image/jpeg', len(data), {'Cache-Control': 'private, no-store'})
        if self.command != 'HEAD':
            self.wfile.write(data)

    def _photo_put(self, name):
        """Store a photo's JPEG for the signed-in account. Same name, same photo, so a repeat is accepted and changes nothing."""
        db = connect()
        try:
            u = self._user(db)
        finally:
            db.close()
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = -1
        if not u or n <= 0 or n > MAX_PHOTO:
            self.close_connection = True  # the body is not read
            return self._json(401 if not u else 413, {'error': 'Not signed in.' if not u else 'A photo must be between 1 byte and %d MB.' % (MAX_PHOTO // 2 ** 20)})
        data = self.rfile.read(n)
        if not data.startswith(b'\xff\xd8\xff'):
            return self._json(400, {'error': 'Photos must be JPEG.'})
        d = PHOTO_DIR / str(u['id'])
        d.mkdir(parents=True, exist_ok=True)
        f = d / name
        if f.is_file():
            return self._json(200, {'ok': True, 'existed': True})
        if sum(p.stat().st_size for p in d.iterdir() if p.is_file()) + n > PHOTO_QUOTA:
            return self._json(413, {'error': 'Photo storage for this account is full (%d MB).' % (PHOTO_QUOTA // 2 ** 20)})
        tmp = d / (name + '.part')
        tmp.write_bytes(data)
        os.replace(tmp, f)
        self._json(200, {'ok': True, 'existed': False})

    def do_POST(self):
        path = urlsplit(self.path).path
        if self._pending(path):
            return
        if path == '/api/sync':
            return self._sync()
        self._data = self._body()  # always read, so a refused request cannot leave its body to be parsed as the next one
        if path == '/api/hit':
            return self._hit()
        if path == '/api/login':
            return self._login()
        if path == '/api/register':
            return self._register()
        if path == '/api/logout':
            return self._logout()
        if path == '/api/password':
            return self._password()
        if path == '/api/admin/users':
            return self._admin_add()
        if path in ('/api/share', '/api/unshare'):
            return self._share(path == '/api/share')
        if path in ('/api/coach/set', '/api/coach/revert'):
            return self._coach_set(path == '/api/coach/revert')
        self._json(404, {'error': 'Not found.'})

    def _open_session(self, db, row):
        token, now = secrets.token_urlsafe(32), int(time.time())
        db.execute('DELETE FROM sessions WHERE expires_at <= ?', (now,))
        db.execute('INSERT INTO sessions (token_hash, user_id, device, created_at, expires_at) VALUES (?,?,?,?,?)',
                   (token_hash(token), row['id'], str(self._data.get('device', ''))[:64], now, now + SESSION_DAYS * 86400))
        db.execute('UPDATE users SET last_login = ? WHERE id = ?', (now, row['id']))
        db.commit()
        # id + createdAt say which account this is: a name can be deleted and made again (and SQLite may hand the same id to the next new user), so the app tells accounts apart by both
        return {'token': token, 'username': row['username'], 'isAdmin': bool(row['is_admin']), 'mustChange': bool(row['must_change']), 'id': row['id'], 'createdAt': row['created_at'], 'expiresAt': now + SESSION_DAYS * 86400}

    def _login(self):
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        name, password = clean_name(str(data.get('username', ''))), str(data.get('password', ''))
        key = '%s|%s' % (self._peer(), name or '')
        if throttled(key):
            return self._json(429, {'error': 'Too many wrong passwords. Try again in 15 minutes.'}, {'Retry-After': str(FAIL_WINDOW)})
        db = connect()
        try:
            row = db.execute('SELECT * FROM users WHERE username = ?', (name,)).fetchone() if name else None
            if row and row['is_admin'] and ADMIN_PRIVATE_ONLY and self._public():  # refused before the password is looked at: nobody can guess it from here
                return self._json(403, {'error': 'Admin accounts cannot sign in from the public address. Use the Pi\'s own address or Tailscale.'})
            if not check_password(row, password):
                record_fail(key)
                return self._json(401, {'error': 'Wrong username or password.'})
            clear_fails(key)
            return self._json(200, self._open_session(db, row))
        finally:
            db.close()

    def _register(self):
        if not SIGNUP:
            return self._json(403, {'error': 'Sign-up is closed. Contact %s.' % ADMIN_CONTACT})
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        name, password = clean_name(str(data.get('username', ''))), str(data.get('password', ''))
        key = 'signup|%s' % self._peer()
        if throttled(key, MAX_SIGNUPS, SIGNUP_WINDOW):
            return self._json(429, {'error': 'Too many sign-up attempts. Try again later or contact %s.' % ADMIN_CONTACT}, {'Retry-After': str(SIGNUP_WINDOW)})
        record_fail(key)
        if not name:
            return self._json(400, {'error': 'Username: an email address, or 1 to 64 letters, digits, dot, dash or underscore.'})
        if len(password) < MIN_PASSWORD:
            return self._json(400, {'error': 'Use a password of at least %d characters.' % MIN_PASSWORD})
        taken = {'error': 'The username "%s" is already taken. Choose another, or contact %s if it is yours.' % (name, ADMIN_CONTACT)}
        db = connect()
        try:
            if db.execute('SELECT 1 FROM users WHERE username = ?', (name,)).fetchone():
                return self._json(409, taken)
            salt, h = hash_password(password)
            try:
                cur = db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at) VALUES (?,?,?,?)', (name, salt, h, int(time.time())))
            except sqlite3.IntegrityError:
                return self._json(409, taken)  # someone took it a moment ago
            row = db.execute('SELECT * FROM users WHERE id = ?', (cur.lastrowid,)).fetchone()
            return self._json(201, self._open_session(db, row))
        finally:
            db.close()

    def _hit(self):
        """An anonymous visit counter. Stores one row per (day, random id, event) and never the address, so nobody can be traced from it."""
        d = self._data
        if d is None:
            return self._json(400, {'error': 'Bad request.'})
        key = 'hit|%s' % self._peer()
        if throttled(key, MAX_HITS, 3600):
            return self._json(429, {'error': 'Slow down.'})
        record_fail(key)
        vid, event = str(d.get('vid', '')), str(d.get('event', ''))
        if not re.fullmatch(r'[A-Za-z0-9-]{8,40}', vid) or event not in HIT_EVENTS:
            return self._json(400, {'error': 'Bad request.'})
        def word(k, pat, n):
            v = str(d.get(k, ''))[:n]
            return v if re.fullmatch(pat, v) else ''
        db = connect()
        try:
            db.execute('INSERT OR IGNORE INTO hits (day, vid, event, tz, lang, device, src, standalone, ig) VALUES (?,?,?,?,?,?,?,?,?)',
                       (time.strftime('%Y-%m-%d'), vid, event, word('tz', r'[A-Za-z0-9_/+-]*', 40), word('lang', r'[A-Za-z0-9-]*', 10),
                        word('device', r'mobile|desktop', 8), word('src', r'[a-z0-9_-]*', 24), 1 if d.get('standalone') else 0, 1 if d.get('ig') else 0))
            db.commit()
        finally:
            db.close()
        self._json(200, {'ok': True})

    def _sync(self):
        """Latest edit wins, per record. The client sends what changed since it last synced and the cursor it has reached."""
        db = connect()
        try:
            u = self._user(db)
            if not u:
                self.close_connection = True  # unread body: do not let it be parsed as the next request
                return self._json(401, {'error': 'Not signed in.'})
            d = self._body(MAX_SYNC_BODY)
            if d is None:
                return self._json(400, {'error': 'Bad request.'})
            changes = d.get('changes') or []
            try:
                cursor = int(d.get('cursor') or 0)
            except (TypeError, ValueError):
                cursor = -1
            if cursor < 0 or not isinstance(changes, list) or len(changes) > SYNC_MAX_CHANGES:
                return self._json(400, {'error': 'Bad request.'})
            now_ms = int(time.time() * 1000)
            clean = []
            for c in changes:
                ok = isinstance(c, dict) and isinstance(c.get('uid'), str) and 1 <= len(c['uid']) <= 200 and c.get('tbl') in SYNC_TABLES \
                    and isinstance(c.get('updatedAt'), int) and not isinstance(c.get('updatedAt'), bool) and c['updatedAt'] >= 0
                deleted = bool(c.get('deleted')) if ok else False
                if ok and not deleted and not isinstance(c.get('data'), dict):
                    ok = False
                blob = None if deleted or not ok else json.dumps(c['data'], separators=(',', ':'))
                if not ok or (blob is not None and len(blob) > MAX_RECORD):
                    return self._json(400, {'error': 'A record was not valid.'})
                clean.append((c['uid'], c['tbl'], blob, min(c['updatedAt'], now_ms + FUTURE_SLACK_MS), 1 if deleted else 0))
            accepted, rejected, gone = [], [], []
            uid_user = u['id']
            if clean:
                db.execute('BEGIN IMMEDIATE')
                try:
                    seq = db.execute('SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?', (uid_user,)).fetchone()[0]
                    for uid, tbl, blob, ts, deleted in clean:
                        row = db.execute('SELECT updated_at, tbl, data, deleted FROM records WHERE user_id = ? AND uid = ?', (uid_user, uid)).fetchone()
                        if row is not None and (ts <= row['updated_at'] or row['tbl'] != tbl):
                            rejected.append(uid)  # the server already has an equal or newer edit
                            continue
                        if tbl in ('settings', 'profile', 'goals') and blob is not None:  # a goal or target the person changed themselves goes in their log too
                            old = tracked(tbl, json.loads(row['data'])) if row is not None and not row['deleted'] and row['data'] else {}
                            if old or tbl == 'goals':
                                log_change(db, uid_user, u['username'], 'self', old, tracked(tbl, json.loads(blob)), now=ts / 1000)
                        seq += 1
                        db.execute('INSERT OR REPLACE INTO records (user_id, uid, tbl, data, updated_at, deleted, seq) VALUES (?,?,?,?,?,?,?)',
                                   (uid_user, uid, tbl, blob, ts, deleted, seq))
                        accepted.append(uid)
                        if tbl == 'photos' and deleted:
                            gone.append(uid)
                    db.commit()
                    for uid in gone:  # a deleted photo's image goes too
                        if PHOTO_RE.match('/api/photo/' + uid):
                            (PHOTO_DIR / str(uid_user) / uid).unlink(missing_ok=True)
                except Exception:
                    db.rollback()
                    raise
            top = db.execute('SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?', (uid_user,)).fetchone()[0]
            reset = cursor > top  # the client has read further than this server has ever written: it is talking to a different or rebuilt database
            if reset:
                cursor = 0
            skip, out, size, more, last = set(accepted), [], 0, False, cursor
            def shape(r):
                return {'uid': r['uid'], 'tbl': r['tbl'], 'data': json.loads(r['data']) if r['data'] is not None else None,
                        'updatedAt': r['updated_at'], 'deleted': bool(r['deleted'])}
            sent = set()
            for uid in rejected:  # tell the client what the server holds instead, so it converges
                r = db.execute('SELECT * FROM records WHERE user_id = ? AND uid = ?', (uid_user, uid)).fetchone()
                out.append(shape(r)); sent.add(uid)
            for r in db.execute('SELECT * FROM records WHERE user_id = ? AND seq > ? ORDER BY seq', (uid_user, cursor)):
                if len(out) >= SYNC_PAGE + len(rejected) or size > SYNC_PAGE_BYTES:
                    more = True
                    break
                last = r['seq']
                if r['uid'] in skip or r['uid'] in sent:
                    continue
                size += len(r['data'] or '')
                out.append(shape(r))
            coached = [r[0] for r in db.execute("SELECT c.username FROM shares s JOIN users c ON c.id = s.coach_id WHERE s.client_id = ? AND s.level = 'manage' ORDER BY c.username", (uid_user,))]
            return self._json(200, {'cursor': max(last, cursor), 'changes': out, 'more': more, 'accepted': accepted, 'reset': reset, 'serverTime': int(time.time() * 1000), 'coachedBy': coached})
        finally:
            db.close()

    def _coach_get(self, path):
        db = connect()
        try:
            u = self._user(db)
            if not u:
                return self._json(401, {'error': 'Not signed in.'})
            if path == '/api/coaches':  # who a client can pick from; never anyone else's name
                return self._json(200, {'coaches': [r[0] for r in db.execute('SELECT username FROM users WHERE is_coach = 1 AND id != ? ORDER BY username', (u['id'],))]})
            if path == '/api/shares':
                mine = [{'name': r[0], 'level': r[1]} for r in db.execute('SELECT c.username, s.level FROM shares s JOIN users c ON c.id = s.coach_id WHERE s.client_id = ? ORDER BY c.username', (u['id'],))]
                clients = [{'name': r[0], 'level': r[1]} for r in db.execute('SELECT c.username, s.level FROM shares s JOIN users c ON c.id = s.client_id WHERE s.coach_id = ? ORDER BY c.username', (u['id'],))]
                return self._json(200, {'sharedWith': mine, 'clients': clients})
            name = clean_name((parse_qs(urlsplit(self.path).query).get('client') or [''])[0])
            if path == '/api/changes' and not name:  # your own log: what was changed on your goals and targets, and by whom
                return self._json(200, {'changes': self._log(db, u['id'], False)})
            row = db.execute('SELECT c.id, s.level FROM users c JOIN shares s ON s.client_id = c.id WHERE c.username = ? AND s.coach_id = ?', (name, u['id'])).fetchone() if name else None
            if not row:
                return self._json(403, {'error': 'This person has not shared their data with you.'})
            if path == '/api/changes':
                return self._json(200, {'client': name, 'level': row['level'], 'changes': self._log(db, row['id'], row['level'] == 'manage')})
            marks = ','.join('?' * len(COACH_TABLES))
            recs = db.execute('SELECT uid, tbl, data, updated_at FROM records WHERE user_id = ? AND deleted = 0 AND tbl IN (%s)' % marks, (row['id'], *sorted(COACH_TABLES))).fetchall()
            return self._json(200, {'client': name, 'level': row['level'], 'records': [{'uid': r['uid'], 'tbl': r['tbl'], 'data': json.loads(r['data']), 'updatedAt': r['updated_at']} for r in recs]})
        finally:
            db.close()

    def _log(self, db, client_id, can_revert):
        cur = current_values(db, client_id) if can_revert else {}
        out = []
        for r in db.execute('SELECT * FROM changes WHERE client_id = ? ORDER BY id DESC LIMIT ?', (client_id, MAX_LOG)):
            new = json.loads(r['new_vals'])
            same = all(cur.get(k) == v for k, v in new.items())  # only while those values are still what this change set
            self_goal = r['kind'] == 'self' and any(k in ('goalKg', 'goalDate') for k in new)  # a person's own goals have their own records: not put back from here
            out.append({'id': r['id'], 'at': r['at'], 'by': r['by_user'], 'kind': r['kind'], 'summary': r['summary'], 'note': r['note'], 'revertOf': r['revert_of'],
                        'revertedBy': r['reverted_by'], 'revertedAt': r['reverted_at'], 'canRevert': bool(can_revert and same and not r['reverted_by'] and r['kind'] != 'revert' and not self_goal)})
        return out

    def _coach_set(self, revert):
        """A coach with "manage" sets the goal, targets and weight goal on a client's account, or puts a logged change back."""
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        db = connect()
        try:
            u = self._user(db)
            if not u:
                return self._json(401, {'error': 'Not signed in.'})
            name = clean_name(str(data.get('client') or ''))
            row = db.execute('SELECT c.id, s.level FROM users c JOIN shares s ON s.client_id = c.id WHERE c.username = ? AND s.coach_id = ?', (name, u['id'])).fetchone() if name else None
            if not row or row['level'] != 'manage':
                return self._json(403, {'error': 'This person has not let you set their goals and targets.'})
            today = str(data.get('today') or '')
            try:
                near = abs((datetime.date.fromisoformat(today) - datetime.date.today()).days) <= 2
            except ValueError:
                near = False
            if not near:
                today = datetime.date.today().isoformat()
            note = str(data.get('note') or '')
            if revert:
                ch = db.execute('SELECT * FROM changes WHERE id = ? AND client_id = ?', (data.get('id'), row['id'])).fetchone()
                if not ch or ch['reverted_by'] or ch['kind'] == 'revert':
                    return self._json(404, {'error': 'There is nothing to put back.'})
                if any(k in ('goalKg', 'goalDate') for k in json.loads(ch['new_vals'])) and ch['kind'] == 'self':
                    return self._json(409, {'error': 'That weight goal was theirs. Set the weight goal directly instead.'})
                cur = current_values(db, row['id'])
                if any(cur.get(k) != v for k, v in json.loads(ch['new_vals']).items()):
                    return self._json(409, {'error': 'Those values have changed since. Set them directly instead.'})
                cid, err = apply_values(db, row['id'], u['username'], json.loads(ch['old_vals']), today, 'revert', note or 'Put back change %d' % ch['id'], ch['id'])
                if err:
                    return self._json(400, {'error': err})
                db.execute('UPDATE changes SET reverted_by = ?, reverted_at = ? WHERE id = ?', (u['username'], int(time.time()), ch['id']))
                db.commit()
                return self._json(200, {'ok': True, 'id': cid})
            vals, err = check_values(data.get('values') if isinstance(data.get('values'), dict) else {})
            if err or not vals:
                return self._json(400, {'error': err or 'Nothing to set.'})
            cid, err = apply_values(db, row['id'], u['username'], vals, today, 'coach', note)
            if err:
                return self._json(400, {'error': err})
            return self._json(200, {'ok': True, 'id': cid})
        finally:
            db.close()

    def _share(self, grant):
        """The client grants or revokes a coach (body: coach, level 'view' or 'manage'). A coach can also drop a client (body: client). Only the client can grant."""
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        db = connect()
        try:
            u = self._user(db)
            if not u:
                return self._json(401, {'error': 'Not signed in.'})
            other = clean_name(str(data.get('coach') or data.get('client') or ''))
            row = db.execute('SELECT id FROM users WHERE username = ?', (other,)).fetchone() if other else None
            if not row:
                return self._json(404, {'error': 'There is no user with that name.'})
            as_client = 'coach' in data
            client_id, coach_id = (u['id'], row['id']) if as_client else (row['id'], u['id'])
            if client_id == coach_id:
                return self._json(400, {'error': 'That is you.'})
            if grant:
                if not as_client:
                    return self._json(400, {'error': 'Only the person sharing can give access.'})
                if db.execute('SELECT COUNT(*) FROM shares WHERE client_id = ?', (client_id,)).fetchone()[0] >= MAX_SHARES:
                    return self._json(400, {'error': 'You can share with at most %d people.' % MAX_SHARES})
                level = 'manage' if data.get('level') == 'manage' else 'view'
                db.execute('INSERT INTO shares (client_id, coach_id, created_at, level) VALUES (?,?,?,?) ON CONFLICT (client_id, coach_id) DO UPDATE SET level = excluded.level', (client_id, coach_id, int(time.time()), level))
            else:
                db.execute('DELETE FROM shares WHERE client_id = ? AND coach_id = ?', (client_id, coach_id))
            db.commit()
            return self._json(200, {'ok': True})
        finally:
            db.close()

    def _password(self):
        """Change your own password. Needs the current one. Every other device is signed out; this one stays."""
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        db = connect()
        try:
            u = self._user(db)
            if not u:
                return self._json(401, {'error': 'Not signed in.'})
            old, new = str(data.get('current', '')), str(data.get('new', ''))
            key = 'pw|%s' % u['username']
            if throttled(key):
                return self._json(429, {'error': 'Too many wrong passwords. Try again in 15 minutes.'}, {'Retry-After': str(FAIL_WINDOW)})
            row = db.execute('SELECT * FROM users WHERE id = ?', (u['id'],)).fetchone()
            if not check_password(row, old):
                record_fail(key)
                return self._json(401, {'error': 'Your current password is wrong.'})
            clear_fails(key)
            if len(new) < MIN_PASSWORD:
                return self._json(400, {'error': 'Use a password of at least %d characters.' % MIN_PASSWORD})
            if new == old:
                return self._json(400, {'error': 'Choose a different password from the one you have now.'})
            salt, h = hash_password(new)
            db.execute('UPDATE users SET pw_salt = ?, pw_hash = ?, must_change = 0 WHERE id = ?', (salt, h, u['id']))
            db.execute('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', (u['id'], u['token_hash']))
            db.commit()
            return self._json(200, {'ok': True})
        finally:
            db.close()

    def _admin_add(self):
        """An admin creates an account with a temporary password; the person must choose their own at first sign-in. Works with sign-up closed."""
        data = self._data
        if data is None:
            return self._json(400, {'error': 'Bad request.'})
        db = connect()
        try:
            u = self._user(db)
            if not u:
                return self._json(401, {'error': 'Not signed in.'})
            if not u['is_admin']:
                return self._json(403, {'error': 'Admins only.'})
            name, password = clean_name(str(data.get('username', ''))), str(data.get('password', ''))
            if not name:
                return self._json(400, {'error': 'Username: an email address, or 1 to 64 letters, digits, dot, dash or underscore.'})
            want_mail = bool(data.get('email'))
            if want_mail and '@' not in name:
                return self._json(400, {'error': 'To email their login the username must be an email address.'})
            if want_mail and not mail_ready():
                return self._json(400, {'error': 'Email is not set up on this server (SMTP_USER and SMTP_PASSWORD).'})
            if want_mail and not password:
                password = secrets.token_urlsafe(9)  # 12 characters; shown to the admin as well as emailed
            if len(password) < MIN_PASSWORD:
                return self._json(400, {'error': 'Use a temporary password of at least %d characters.' % MIN_PASSWORD})
            salt, h = hash_password(password)
            try:
                db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at, must_change) VALUES (?,?,?,?,1)', (name, salt, h, int(time.time())))
            except sqlite3.IntegrityError:
                return self._json(409, {'error': 'The username "%s" is already taken.' % name})
            db.commit()
            out = {'ok': True, 'username': name}
            if want_mail:
                out.update(password=password, emailed=False)
                try:  # the account exists whatever happens next, and the admin is shown the password if the email fails
                    send_mail(name, 'Your Gym & Food Tracker login', 'Hi,\n\nYour account is ready.\n\nOpen: %s\nUsername: %s\nTemporary password: %s\n\nYou will be asked to choose your own password the first time you sign in.\n' % (APP_URL or 'the app address you were given', name, password))
                    out['emailed'] = True
                except Exception as e:  # noqa: BLE001
                    out['emailError'] = ('%s: %s' % (type(e).__name__, e))[:200]
            return self._json(201, out)
        finally:
            db.close()

    def _logout(self):
        db = connect()
        try:
            u = self._user(db)
            if u:
                db.execute('DELETE FROM sessions WHERE token_hash = ?', (u['token_hash'],))
                db.commit()
        finally:
            db.close()
        self._json(200, {'ok': True})

    def _static(self, path):
        if not STATIC.is_dir():
            return self._json(404, {'error': 'App not built. Run npm run build.'})
        rel = unquote(path).lstrip('/')
        target = (STATIC / rel).resolve()
        inside = target == STATIC or STATIC in target.parents
        if not inside or not target.is_file():
            target = STATIC / 'index.html'  # client-side routes (/food, /body, ...)
        if not target.is_file():
            return self._json(404, {'error': 'Not found.'})
        ctype = mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
        immutable = 'assets' in target.relative_to(STATIC).parts
        extra = {'Cache-Control': 'public, max-age=31536000, immutable' if immutable else 'no-cache'}
        if 'gzip' in self.headers.get('Accept-Encoding', '') and (ctype.startswith('text/') or ctype in COMPRESSIBLE):
            data = gzipped(target)  # the app is ~3.4 MB raw and ~0.8 MB gzipped: a visitor on a phone should not wait for the Pi's upload link
            extra.update({'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding'})
        else:
            data = target.read_bytes()
        self._headers(200, ctype, len(data), extra)
        if self.command != 'HEAD':
            self.wfile.write(data)


COMPRESSIBLE = ('application/javascript', 'text/javascript', 'application/json', 'application/manifest+json', 'image/svg+xml', 'application/xml')
_gz, _gz_lock = {}, threading.Lock()


def gzipped(f):
    """A file's gzip, made once per version of the file and kept in memory."""
    st = f.stat()
    k = (str(f), st.st_mtime_ns, st.st_size)
    with _gz_lock:
        hit = _gz.get(k)
    if hit is None:
        hit = gzip.compress(f.read_bytes(), 6)
        with _gz_lock:
            for old in [o for o in _gz if o[0] == k[0]]:
                del _gz[old]
            _gz[k] = hit
    return hit


def visit_stats(db, days=30):
    """Counts of distinct visitors (random ids), by day and by where they came from. No addresses are stored, so 'where' is the device's time zone."""
    since = time.strftime('%Y-%m-%d', time.localtime(time.time() - days * 86400))
    q = lambda sql, *a: [list(r) for r in db.execute(sql, a)]
    ev = {e: db.execute('SELECT COUNT(DISTINCT vid) FROM hits WHERE event = ? AND day >= ?', (e, since)).fetchone()[0] for e in HIT_EVENTS}
    ev['visitorsEver'] = db.execute("SELECT COUNT(DISTINCT vid) FROM hits WHERE event = 'visit'").fetchone()[0]
    ev['installed'] = db.execute("SELECT COUNT(DISTINCT vid) FROM hits WHERE event = 'visit' AND standalone = 1 AND day >= ?", (since,)).fetchone()[0]
    ev['instagramBrowser'] = db.execute("SELECT COUNT(DISTINCT vid) FROM hits WHERE event = 'visit' AND ig = 1 AND day >= ?", (since,)).fetchone()[0]
    by = lambda col: q("SELECT %s, COUNT(DISTINCT vid) n FROM hits WHERE event = 'visit' AND day >= ? GROUP BY 1 ORDER BY n DESC LIMIT 8" % col, since)
    return {'days': days, 'totals': ev,
            'perDay': q("SELECT day, COUNT(DISTINCT vid) FROM hits WHERE event = 'visit' AND day >= ? GROUP BY day ORDER BY day", since),
            'byTimezone': by('tz'), 'byDevice': by('device'), 'bySource': by('src'), 'byLanguage': by('lang')}


# ───────── the change log: who set which goal or target, and putting it back ─────────
def tracked(tbl, d):
    """The values of a record that belong in the change log (targets, the goal, the weight goal); nothing else is logged."""
    if not isinstance(d, dict):
        return {}
    if tbl == 'settings':
        return {k: d[k] for k in TARGET_KEYS if k in d}
    if tbl == 'profile':
        return {'goal': d['goal']} if 'goal' in d else {}
    if tbl == 'goals' and d.get('kind') == 'body_weight':
        return {'goalKg': d.get('targetValue'), 'goalDate': d.get('targetDate') or None}
    return {}


def describe(old, new):
    parts = []
    for k, v in new.items():
        o = old.get(k)
        parts.append('%s %s' % (LABEL[k], v if o is None else '%s → %s' % (o, v)) if o != v else '')
    return ', '.join(x for x in parts if x)


def log_change(db, client_id, by, kind, old, new, note='', revert_of=None, now=None):
    changed = {k: v for k, v in new.items() if old.get(k) != v}
    if not changed:
        return None
    before = {k: old.get(k) for k in changed}
    cur = db.execute('INSERT INTO changes (client_id, at, by_user, kind, summary, old_vals, new_vals, note, revert_of) VALUES (?,?,?,?,?,?,?,?,?)',
                     (client_id, int(now or time.time()), by, kind, describe(before, changed), json.dumps(before), json.dumps(changed), note[:200], revert_of))
    db.execute('DELETE FROM changes WHERE client_id = ? AND id NOT IN (SELECT id FROM changes WHERE client_id = ? ORDER BY id DESC LIMIT 1000)', (client_id, client_id))
    return cur.lastrowid


def get_record(db, user_id, uid):
    r = db.execute('SELECT data FROM records WHERE user_id = ? AND uid = ? AND deleted = 0', (user_id, uid)).fetchone()
    return json.loads(r['data']) if r else None


def put_record(db, user_id, uid, tbl, data):
    """Write a record as a new edit, so every device the person signs in on picks it up. Call inside BEGIN IMMEDIATE."""
    row = db.execute('SELECT updated_at FROM records WHERE user_id = ? AND uid = ?', (user_id, uid)).fetchone()
    ts = max(int(time.time() * 1000), row['updated_at'] + 1 if row else 0)
    seq = db.execute('SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?', (user_id,)).fetchone()[0] + 1
    db.execute('INSERT OR REPLACE INTO records (user_id, uid, tbl, data, updated_at, deleted, seq) VALUES (?,?,?,?,?,?,?)',
               (user_id, uid, tbl, None if data is None else json.dumps(data, separators=(',', ':')), ts, 0 if data is not None else 1, seq))


def history_after(old, new, today):
    """Mirror of historyAfter in src/lib/targets.ts: the new targets count from `today`; earlier days keep theirs."""
    pick = lambda d: {k: d.get(k) for k in TARGET_KEYS}
    if pick(old) == pick(new):
        return old.get('history')
    before = old.get('history') or [dict(pick(old), **{'from': '0000-00-00'})]
    return [h for h in before if h['from'] < today] + [dict(pick(new), **{'from': today})]


def current_values(db, client_id):
    st, pr, gl = get_record(db, client_id, 'settings:1'), get_record(db, client_id, 'profile:1'), get_record(db, client_id, WEIGHT_GOAL_UID)
    cur = {k: (st or DEFAULT_SETTINGS).get(k) for k in TARGET_KEYS}
    cur['goal'] = pr.get('goal') if pr else None
    cur['goalKg'], cur['goalDate'] = (gl.get('targetValue'), gl.get('targetDate') or None) if gl else (None, None)
    return cur


def check_values(vals):
    """Returns (clean, error). Only known keys, each inside its range."""
    out = {}
    for k, v in vals.items():
        if k in TARGET_KEYS:
            lo, hi = LIMITS[k]
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v != int(v) or not lo <= v <= hi:
                return None, '%s must be a whole number from %d to %d.' % (LABEL[k], lo, hi)
            out[k] = int(v)
        elif k == 'goal':
            if v not in GOALS:
                return None, 'That is not a goal the app knows.'
            out[k] = v
        elif k == 'goalKg':
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not 20 <= v <= 300:
                return None, 'The weight goal must be 20 to 300 kg.'
            out[k] = round(float(v), 1)
        elif k == 'goalDate':
            try:
                datetime.date.fromisoformat(v) if v else None
            except (TypeError, ValueError):
                return None, 'The weight goal date must look like 2026-08-31.'
            out[k] = v or None
        else:
            return None, 'You cannot set that.'
    return out, None


def apply_values(db, client_id, by, vals, today, kind='coach', note='', revert_of=None):
    """Set goal, targets and weight goal on a client's account and log it. Returns (change id, error). Runs in its own transaction."""
    db.execute('BEGIN IMMEDIATE')
    try:
        old = current_values(db, client_id)
        new = {k: v for k, v in vals.items() if old.get(k) != v}
        if not new:
            db.rollback()
            return None, 'That is already how it is set.'
        st = get_record(db, client_id, 'settings:1')
        if any(k in TARGET_KEYS for k in new):
            base = st or dict(DEFAULT_SETTINGS)
            nxt = dict(base, **{k: new[k] for k in TARGET_KEYS if k in new})
            h = history_after(base, nxt, today)
            if h:
                nxt['history'] = h
            put_record(db, client_id, 'settings:1', 'settings', nxt)
        if 'goal' in new:
            pr = get_record(db, client_id, 'profile:1')
            if not pr:
                db.rollback()
                return None, 'Ask them to fill in their profile first (sex, height, birth date). Then you can set the goal.'
            put_record(db, client_id, 'profile:1', 'profile', dict(pr, goal=new['goal'], goalChosen=True))
        if 'goalKg' in new or 'goalDate' in new:
            gl = get_record(db, client_id, WEIGHT_GOAL_UID)
            if new.get('goalKg', old['goalKg'] if gl else None) is None:
                put_record(db, client_id, WEIGHT_GOAL_UID, 'goals', None)  # putting back "no weight goal"
            else:
                w = db.execute("SELECT data FROM records WHERE user_id = ? AND tbl = 'bodyWeight' AND deleted = 0 ORDER BY json_extract(data, '$.date') DESC LIMIT 1", (client_id,)).fetchone()
                start = json.loads(w['data']).get('kg') if w else None
                g = dict(gl or {'kind': 'body_weight', 'startValue': start, 'createdAt': today})
                g.update(targetValue=new.get('goalKg', old['goalKg']), targetDate=new.get('goalDate', old['goalDate']), achievedAt=None)
                if g['targetValue'] is None:
                    db.rollback()
                    return None, 'Give a weight goal in kg as well.'
                put_record(db, client_id, WEIGHT_GOAL_UID, 'goals', g)
        cid = log_change(db, client_id, by, kind, old, new, note, revert_of)
        db.commit()
        return cid, None
    except Exception:
        db.rollback()
        raise


# ───────── default admin ─────────
# ───────── backups ─────────
def check_copy(integrity, users, live_users):
    """A copy is good if SQLite says it is intact and it has at least as many users as the live database had after it (a user added during the copy can only make the live count bigger, not the copy's)."""
    if integrity != 'ok' or users < live_users:
        raise RuntimeError('The database copy did not check out (%s, %d of %d users). Nothing was replaced.' % (integrity, users, live_users))


def backup(dest=None, day=None):
    """One consistent copy of the whole database (every user, including ones added later) plus every photo.
    db/app-YYYY-MM-DD.db is a snapshot made with SQLite's online backup, so it is safe while the server runs; running twice in a day replaces that day's copy.
    photos/<account id>/<name> is a mirror: a photo's name is its identity and it is never changed, so only photos not yet copied are copied.
    Nothing is ever deleted from the backup folder. Returns what it did, and raises if the copy does not check out."""
    dest = Path(dest or BACKUP_DIR)
    day = day or datetime.date.today().isoformat()
    (dest / 'db').mkdir(parents=True, exist_ok=True)
    final, part = dest / 'db' / ('app-%s.db' % day), dest / 'db' / ('app-%s.db.part' % day)
    part.unlink(missing_ok=True)
    src = sqlite3.connect(DB_PATH, timeout=30)
    out = sqlite3.connect(part)
    try:
        src.backup(out)
        out.commit()
        users = out.execute('SELECT COUNT(*) FROM users').fetchone()[0]
        records = out.execute('SELECT COUNT(*) FROM records').fetchone()[0]
        ok = out.execute('PRAGMA integrity_check').fetchone()[0]
        live = src.execute('SELECT COUNT(*) FROM users').fetchone()[0]
    finally:
        out.close()
        src.close()
    try:
        check_copy(ok, users, live)
    except RuntimeError:
        part.unlink(missing_ok=True)  # a bad copy never replaces yesterday's good one
        raise
    os.replace(part, final)
    copied = skipped = 0
    if PHOTO_DIR.is_dir():
        for d in sorted(p for p in PHOTO_DIR.iterdir() if p.is_dir()):
            for f in sorted(p for p in d.iterdir() if p.is_file() and not p.name.endswith('.part')):
                t = dest / 'photos' / d.name / f.name
                if t.is_file() and t.stat().st_size == f.stat().st_size:
                    skipped += 1
                    continue
                t.parent.mkdir(parents=True, exist_ok=True)
                tmp = t.with_name(t.name + '.part')
                shutil.copyfile(f, tmp)
                os.replace(tmp, t)
                copied += 1
    return {'db': str(final), 'users': users, 'records': records, 'photosCopied': copied, 'photosAlreadyThere': skipped}


def ensure_admin(db):
    """If nobody is an admin, make the user "admin". A new one gets a random password (or ADMIN_PASSWORD), shown once."""
    if db.execute('SELECT 1 FROM users WHERE is_admin = 1').fetchone():
        return
    row = db.execute("SELECT id FROM users WHERE username = 'admin'").fetchone()
    if row:
        db.execute('UPDATE users SET is_admin = 1 WHERE id = ?', (row['id'],))
        db.commit()
        print('The existing user "admin" is now the admin. Its password is unchanged.')
        return
    given = os.environ.get('ADMIN_PASSWORD')
    if given is not None and len(given) < MIN_PASSWORD:
        sys.exit('ADMIN_PASSWORD must be at least %d characters.' % MIN_PASSWORD)
    pw = given or secrets.token_urlsafe(9)
    salt, h = hash_password(pw)
    db.execute('INSERT INTO users (username, pw_salt, pw_hash, is_admin, created_at) VALUES (?,?,?,1,?)', ('admin', salt, h, int(time.time())))
    db.commit()
    print('Created the admin user "admin".')
    print('Password: %s' % pw if not given else 'Password: the one in ADMIN_PASSWORD.')
    print('Shown once. Change it with: python3 server/server.py passwd admin')


# ───────── command line ─────────
def ask_password(confirm=True):
    pw = getpass.getpass('Password: ')
    if len(pw) < MIN_PASSWORD:
        sys.exit('Use at least %d characters.' % MIN_PASSWORD)
    if confirm and getpass.getpass('Again: ') != pw:
        sys.exit('The two passwords differ.')
    return pw


def cli(argv):
    cmd = argv[0] if argv else 'serve'
    if cmd == 'serve':
        db = connect()
        ensure_admin(db)
        db.close()
        print('Serving %s on http://%s:%d  (database %s)' % (STATIC, HOST, PORT, DB_PATH))
        try:
            ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
        except KeyboardInterrupt:
            pass
        return
    if cmd == 'backup':
        r = backup()
        print('Backed up %(users)d users and %(records)d records to %(db)s; photos: %(photosCopied)d copied, %(photosAlreadyThere)d already there.' % r)
        return
    db = connect()
    try:
        if cmd == 'users':
            for r in db.execute('SELECT username, is_admin, is_coach, created_at, last_login, last_seen FROM users ORDER BY id'):
                seen = time.strftime('%Y-%m-%d %H:%M', time.localtime(r['last_login'])) if r['last_login'] else 'never'
                last = time.strftime('%Y-%m-%d %H:%M', time.localtime(r['last_seen'])) if r['last_seen'] else 'never'
                print('%-28s %s%s  created %s  last login %s  last seen %s' % (r['username'], 'A' if r['is_admin'] else ' ', 'C' if r['is_coach'] else ' ', time.strftime('%Y-%m-%d', time.localtime(r['created_at'])), seen, last))
            return
        if len(argv) < 2:
            sys.exit(__doc__)
        name = clean_name(argv[1])
        if not name:
            sys.exit('Name: an email address, or 1 to 64 letters, digits, dot, dash or underscore.')
        if cmd == 'adduser':
            if db.execute('SELECT 1 FROM users WHERE username = ?', (name,)).fetchone():
                sys.exit('%s already exists.' % name)
            salt, h = hash_password(ask_password())
            db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at, must_change) VALUES (?,?,?,?,1)', (name, salt, h, int(time.time())))
            db.commit()
            print('Created %s. This is a temporary password: they must choose their own when they first sign in.' % name)
        elif cmd in ('makecoach', 'rmcoach'):
            if not db.execute('UPDATE users SET is_coach = ? WHERE username = ?', (1 if cmd == 'makecoach' else 0, name)).rowcount:
                sys.exit('No such user.')
            db.commit()
            print('%s is %s in the clients\' coach list.' % (name, 'now' if cmd == 'makecoach' else 'no longer'))
        elif cmd == 'forcechange':
            if not db.execute('UPDATE users SET must_change = 1 WHERE username = ?', (name,)).rowcount:
                sys.exit('No such user.')
            db.commit()
            print('%s must choose a new password at their next sign-in.' % name)
        elif cmd == 'passwd':
            row = db.execute('SELECT id FROM users WHERE username = ?', (name,)).fetchone()
            if not row:
                sys.exit('No such user.')
            salt, h = hash_password(ask_password())
            db.execute('UPDATE users SET pw_salt = ?, pw_hash = ? WHERE id = ?', (salt, h, row['id']))
            db.execute('DELETE FROM sessions WHERE user_id = ?', (row['id'],))
            db.commit()
            print('Password changed for %s. They are signed out everywhere.' % name)
        elif cmd in ('deluser', 'rmadmin', 'makeadmin'):
            row = db.execute('SELECT id, is_admin FROM users WHERE username = ?', (name,)).fetchone()
            if not row:
                sys.exit('No such user.')
            last = row['is_admin'] and db.execute('SELECT COUNT(*) FROM users WHERE is_admin = 1').fetchone()[0] == 1
            if cmd == 'makeadmin':
                db.execute('UPDATE users SET is_admin = 1 WHERE id = ?', (row['id'],))
                print('%s is an admin.' % name)
            elif last:
                sys.exit('%s is the last admin. Make someone else an admin first.' % name)
            elif cmd == 'rmadmin':
                db.execute('UPDATE users SET is_admin = 0 WHERE id = ?', (row['id'],))
                print('%s is no longer an admin.' % name)
            else:
                db.execute('DELETE FROM users WHERE id = ?', (row['id'],))
                shutil.rmtree(PHOTO_DIR / str(row['id']), ignore_errors=True)
                print('Deleted %s.' % name)
            db.commit()
        else:
            sys.exit(__doc__)
    finally:
        db.close()


if __name__ == '__main__':
    cli(sys.argv[1:])
