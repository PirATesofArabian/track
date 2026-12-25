"""Run: python3 server/test_server.py"""
import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer

tmp = tempfile.mkdtemp()
os.makedirs(os.path.join(tmp, 'dist', 'assets'))
open(os.path.join(tmp, 'dist', 'index.html'), 'w').write('<html>app</html>')
open(os.path.join(tmp, 'dist', 'assets', 'a.js'), 'w').write('x=1')
open(os.path.join(tmp, 'secret.txt'), 'w').write('nope')
os.environ.update(DB=os.path.join(tmp, 'app.db'), STATIC=os.path.join(tmp, 'dist'), ADMIN_PASSWORD='admin-pass-123')

import server  # noqa: E402


class T(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db = server.connect()
        salt, h = server.hash_password('correct horse')
        db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at) VALUES (?,?,?,?)', ('yash', salt, h, int(time.time())))
        db.commit()
        server.ensure_admin(db)
        db.close()
        cls.srv = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def call(self, method, path, body=None, token=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = {'Content-Type': 'application/json'}
        if token:
            h['Authorization'] = 'Bearer ' + token
        c.request(method, path, json.dumps(body) if body is not None else None, h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        try:
            return r.status, json.loads(raw), r
        except ValueError:
            return r.status, raw, r

    def test_flow(self):
        self.assertEqual(self.call('GET', '/api/me')[0], 401)
        s, d, _ = self.call('POST', '/api/login', {'username': 'YASH ', 'password': 'wrong'})
        self.assertEqual(s, 401)
        s, d, _ = self.call('POST', '/api/login', {'username': 'nobody', 'password': 'x'})
        self.assertEqual((s, d['error']), (401, 'Wrong username or password.'))  # same message as a wrong password
        s, d, _ = self.call('POST', '/api/login', {'username': ' Yash ', 'password': 'correct horse', 'device': 'phone'})
        self.assertEqual(s, 200)
        tok = d['token']
        self.assertEqual({k: v for k, v in self.call('GET', '/api/me', token=tok)[1].items() if k in ('username', 'isAdmin', 'mustChange')}, {'username': 'yash', 'isAdmin': False, 'mustChange': False})
        db = server.connect()
        stored = db.execute('SELECT token_hash FROM sessions').fetchone()[0]
        db.close()
        self.assertNotEqual(stored, tok)  # only a hash is stored
        self.assertEqual(self.call('POST', '/api/logout', token=tok)[0], 200)
        self.assertEqual(self.call('GET', '/api/me', token=tok)[0], 401)

    def test_expired_session(self):
        _, d, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        db = server.connect()
        db.execute('UPDATE sessions SET expires_at = 1')
        db.commit()
        db.close()
        self.assertEqual(self.call('GET', '/api/me', token=d['token'])[0], 401)

    def test_bad_input(self):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('POST', '/api/login', 'not json', {'Content-Length': '8'})
        self.assertEqual(c.getresponse().status, 400)
        c.close()
        self.assertEqual(self.call('POST', '/api/login', {'username': 5, 'password': None})[0], 401)

    def test_static_and_traversal(self):
        s, body, r = self.call('GET', '/food')
        self.assertEqual((s, body), (200, b'<html>app</html>'))  # client route falls back to index.html
        s, _, r = self.call('GET', '/assets/a.js')
        self.assertIn('immutable', r.getheader('Cache-Control'))
        for p in ('/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt'):
            s, body, _ = self.call('GET', p)
            self.assertNotEqual(body, b'nope', p)

    def test_register_and_taken(self):
        s, d, _ = self.call('POST', '/api/register', {'username': ' Sam ', 'password': 'longenough1'})
        self.assertEqual((s, d['username'], d['isAdmin']), (201, 'sam', False))
        self.assertEqual({k: v for k, v in self.call('GET', '/api/me', token=d['token'])[1].items() if k in ('username', 'isAdmin', 'mustChange')}, {'username': 'sam', 'isAdmin': False, 'mustChange': False})
        s, d, _ = self.call('POST', '/api/register', {'username': 'SAM', 'password': 'otherpass12'})
        self.assertEqual(s, 409)
        self.assertIn('already taken', d['error'])
        self.assertIn('contact', d['error'])
        s, d, _ = self.call('POST', '/api/register', {'username': 'yash', 'password': 'otherpass12'})
        self.assertEqual(s, 409)
        self.assertEqual(self.call('POST', '/api/register', {'username': 'new1', 'password': 'short'})[0], 400)
        self.assertEqual(self.call('POST', '/api/register', {'username': 'bad name!', 'password': 'longenough1'})[0], 400)
        for bad in ('a@b', '@x.com', 'a@@b.com', 'a b@c.com', 'plus+sign', 'x' * 65, ''):
            self.assertIsNone(server.clean_name(bad), bad)
        self.assertEqual(server.clean_name('x' * 64), 'x' * 64)
        s, d, _ = self.call('POST', '/api/register', {'username': ' Mail.Me+gym@Example.COM ', 'password': 'longenough1'})  # an email address is a username, in lower case
        self.assertEqual((s, d['username']), (201, 'mail.me+gym@example.com'))
        self.assertEqual(self.call('POST', '/api/login', {'username': 'MAIL.ME+gym@example.com', 'password': 'longenough1'})[0], 200)
        # the original password still works: a taken name never overwrites the account
        self.assertEqual(self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})[0], 200)

    def test_admin(self):
        db = server.connect()
        self.assertEqual(db.execute('SELECT username FROM users WHERE is_admin = 1').fetchall()[0][0], 'admin')
        db.close()
        _, d, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        self.assertTrue(d['isAdmin'])
        s, body, _ = self.call('GET', '/api/admin/users', token=d['token'])
        self.assertEqual(s, 200)
        names = [u['username'] for u in body['users']]
        self.assertIn('yash', names)
        self.assertNotIn('pw_hash', json.dumps(body))
        _, u, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        self.assertEqual(self.call('GET', '/api/admin/users', token=u['token'])[0], 403)
        self.assertEqual(self.call('GET', '/api/admin/users')[0], 401)

    def via_funnel(self, method, path, body=None, token=None, ip='203.0.113.7'):
        """A request as the Tailscale Funnel forwards it: from 127.0.0.1, with its marker header and the visitor's address."""
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        h = {'Content-Type': 'application/json', 'Tailscale-Funnel-Request': '?1', 'X-Forwarded-For': ip}
        if token:
            h['Authorization'] = 'Bearer ' + token
        c.request(method, path, json.dumps(body) if body is not None else None, h)
        r = c.getresponse()
        raw = r.read()
        c.close()
        return r.status, json.loads(raw)

    def test_admin_is_refused_on_the_public_address(self):
        pw = os.environ['ADMIN_PASSWORD']
        # on the Pi's own address (no Funnel header) an admin signs in and works
        s, d, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        self.assertEqual(s, 200)
        priv = d['token']
        con = server.connect()
        con.execute("UPDATE users SET is_admin = 1 WHERE username = 'yash'"); con.commit(); con.close()
        try:
            # through Funnel: the right password is refused, a wrong one too, and the answer does not reveal which
            s, d = self.via_funnel('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
            self.assertEqual(s, 403)
            self.assertIn('public address', d['error'])
            self.assertEqual(self.via_funnel('POST', '/api/login', {'username': 'yash', 'password': 'wrong'})[0], 403)
            # a session made on the private side is no use through Funnel, and still works at home
            self.assertEqual(self.via_funnel('GET', '/api/me', token=priv)[0], 401)
            self.assertEqual(self.via_funnel('GET', '/api/admin/users', token=priv)[0], 401)
            self.assertEqual(self.call('GET', '/api/me', token=priv)[1]['isAdmin'], True)
            # a client is not affected
            s, d = self.via_funnel('POST', '/api/login', {'username': 'anu', 'password': 'wrong-wrong'})
            self.assertEqual(s, 401)
            # the wrong-password limit is per visitor address, not shared by everybody behind the proxy
            for _ in range(server.MAX_FAILS):
                self.assertEqual(self.via_funnel('POST', '/api/login', {'username': 'nobody2', 'password': 'x'}, ip='198.51.100.1')[0], 401)
            self.assertEqual(self.via_funnel('POST', '/api/login', {'username': 'nobody2', 'password': 'x'}, ip='198.51.100.1')[0], 429)
            self.assertEqual(self.via_funnel('POST', '/api/login', {'username': 'nobody2', 'password': 'x'}, ip='198.51.100.2')[0], 401)
            # and the switch can be turned off
            server.ADMIN_PRIVATE_ONLY = False
            try:
                self.assertEqual(self.via_funnel('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})[0], 200)
            finally:
                server.ADMIN_PRIVATE_ONLY = True
        finally:
            con = server.connect()
            con.execute("UPDATE users SET is_admin = 0 WHERE username = 'yash'"); con.commit(); con.close()

    def test_admin_adds_user_who_must_change_password(self):
        _, adm, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        a = adm['token']
        _, yash, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        # only an admin can add a user, and bad input is refused
        self.assertEqual(self.call('POST', '/api/admin/users', {'username': 'x1', 'password': 'temp-pass-1'})[0], 401)
        self.assertEqual(self.call('POST', '/api/admin/users', {'username': 'x1', 'password': 'temp-pass-1'}, yash['token'])[0], 403)
        self.assertEqual(self.call('POST', '/api/admin/users', {'username': 'bad name', 'password': 'temp-pass-1'}, a)[0], 400)
        self.assertEqual(self.call('POST', '/api/admin/users', {'username': 'x1', 'password': 'short'}, a)[0], 400)
        self.assertEqual(self.call('POST', '/api/admin/users', {'username': 'YASH', 'password': 'temp-pass-1'}, a)[0], 409)
        # it works with sign-up closed, and the health reply says it is closed
        server.SIGNUP = False
        try:
            self.assertEqual(self.call('GET', '/api/health')[1], {'ok': True, 'signup': False})
            self.assertEqual(self.call('POST', '/api/register', {'username': 'x9', 'password': 'temp-pass-1'})[0], 403)
            s, d, _ = self.call('POST', '/api/admin/users', {'username': ' Anu ', 'password': 'temp-pass-1'}, a)
            self.assertEqual((s, d), (201, {'ok': True, 'username': 'anu'}))
        finally:
            server.SIGNUP = True
        self.assertEqual(self.call('GET', '/api/health')[1], {'ok': True, 'signup': True})
        users = {u['username']: u for u in self.call('GET', '/api/admin/users', token=a)[1]['users']}
        self.assertTrue(users['anu']['mustChange'])
        self.assertFalse(users['yash']['mustChange'])
        # she signs in with the temporary password and is told to choose her own; two devices
        s, d, _ = self.call('POST', '/api/login', {'username': 'anu', 'password': 'temp-pass-1', 'device': 'phone'})
        self.assertEqual((s, d['mustChange']), (200, True))
        t1 = d['token']
        t2 = self.call('POST', '/api/login', {'username': 'anu', 'password': 'temp-pass-1', 'device': 'laptop'})[1]['token']
        self.assertEqual(self.call('GET', '/api/me', token=t1)[1]['mustChange'], True)
        # until then nothing else works: data, sharing, photos, the admin list, even sign-out of nothing else
        for method, path, body in (('POST', '/api/sync', {'cursor': 0, 'changes': []}), ('GET', '/api/shares', None), ('GET', '/api/changes', None),
                                   ('POST', '/api/share', {'coach': 'yash', 'level': 'view'}), ('GET', '/api/photo/abc123', None), ('GET', '/api/admin/users', None)):
            s, d, _ = self.call(method, path, body, t1)
            self.assertEqual((s, d.get('mustChange')), (403, True), path)
        self.assertEqual(self.put('abc123', b'\xff\xd8\xff\xe0' + b'x' * 10, t1)[0], 403)
        # a wrong current password, a short one and the same one are refused, and change nothing
        self.assertEqual(self.call('POST', '/api/password', {'current': 'nope-nope-1', 'new': 'my-own-pass-1'}, t1)[0], 401)
        self.assertEqual(self.call('POST', '/api/password', {'current': 'temp-pass-1', 'new': 'short'}, t1)[0], 400)
        self.assertEqual(self.call('POST', '/api/password', {'current': 'temp-pass-1', 'new': 'temp-pass-1'}, t1)[0], 400)
        self.assertEqual(self.call('POST', '/api/password', {'current': 'temp-pass-1', 'new': 'my-own-pass-1'})[0], 401)  # not signed in
        self.assertEqual(self.call('GET', '/api/me', token=t1)[1]['mustChange'], True)
        # choosing her own: this device stays in, the other is signed out, the old password stops working
        self.assertEqual(self.call('POST', '/api/password', {'current': 'temp-pass-1', 'new': 'my-own-pass-1'}, t1)[0], 200)
        self.assertEqual({k: v for k, v in self.call('GET', '/api/me', token=t1)[1].items() if k in ('username', 'isAdmin', 'mustChange')}, {'username': 'anu', 'isAdmin': False, 'mustChange': False})
        self.assertEqual(self.call('GET', '/api/me', token=t2)[0], 401)
        self.assertEqual(self.call('POST', '/api/sync', {'cursor': 0, 'changes': []}, t1)[0], 200)
        self.assertEqual(self.call('POST', '/api/login', {'username': 'anu', 'password': 'temp-pass-1'})[0], 401)
        s, d, _ = self.call('POST', '/api/login', {'username': 'anu', 'password': 'my-own-pass-1'})
        self.assertEqual((s, d['mustChange']), (200, False))
        # anyone can change their own password later, and an old account never had to
        self.assertEqual(self.call('POST', '/api/password', {'current': 'correct horse', 'new': 'another horse 2'}, yash['token'])[0], 200)
        self.assertEqual(self.call('POST', '/api/password', {'current': 'another horse 2', 'new': 'correct horse'}, yash['token'])[0], 200)

    def test_backup(self):
        import shutil as sh
        import sqlite3 as sq
        dest = os.path.join(tmp, 'bk')
        sh.rmtree(dest, ignore_errors=True)
        _, adm, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        # a user with a record and a photo
        s, u, _ = self.call('POST', '/api/register', {'username': 'bk1', 'password': 'longenough1'})
        self.call('POST', '/api/sync', {'cursor': 0, 'changes': [{'uid': 'water:2026-12-20', 'tbl': 'water', 'data': {'date': '2026-12-20', 'ml': 500}, 'updatedAt': int(time.time() * 1000), 'deleted': False}]}, u['token'])
        self.assertEqual(self.put('bkphoto1', b'\xff\xd8\xff\xe0' + b'a' * 50, u['token'])[0], 200)
        r = server.backup(dest, '2026-12-21')
        self.assertEqual((r['photosCopied'], r['photosAlreadyThere']), (self.photo_count(), 0))
        self.assertGreaterEqual(r['users'], 3)
        # the copy is a real database with the same users and records, and it passes SQLite's own check
        c = sq.connect(os.path.join(dest, 'db', 'app-2026-12-21.db'))
        names = {x[0] for x in c.execute('SELECT username FROM users')}
        self.assertTrue({'admin', 'yash', 'bk1'} <= names)
        self.assertEqual(c.execute('SELECT COUNT(*) FROM records').fetchone()[0], r['records'])
        self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
        c.close()
        self.assertFalse([f for f in os.listdir(os.path.join(dest, 'db')) if f.endswith('.part')])
        uid = [str(x) for x in os.listdir(os.path.join(dest, 'photos'))]
        self.assertTrue(any(os.path.exists(os.path.join(dest, 'photos', d, 'bkphoto1')) for d in uid))
        # a user added later is in the next night's copy; photos already copied are not copied again
        self.call('POST', '/api/register', {'username': 'bk2', 'password': 'longenough1'})
        r2 = server.backup(dest, '2026-12-22')
        self.assertEqual(r2['photosCopied'], 0)
        self.assertEqual(r2['photosAlreadyThere'], r['photosCopied'])
        c = sq.connect(os.path.join(dest, 'db', 'app-2026-12-22.db'))
        self.assertIn('bk2', {x[0] for x in c.execute('SELECT username FROM users')})
        c.close()
        c = sq.connect(os.path.join(dest, 'db', 'app-2026-12-21.db'))
        self.assertNotIn('bk2', {x[0] for x in c.execute('SELECT username FROM users')})  # yesterday's copy is untouched
        c.close()
        # a new photo is picked up; deleting a photo or a user on the server never deletes it from the backup
        self.assertEqual(self.put('bkphoto2', b'\xff\xd8\xff\xe0' + b'b' * 50, u['token'])[0], 200)
        self.assertEqual(server.backup(dest, '2026-12-22')['photosCopied'], 1)
        (server.PHOTO_DIR / str(self.uid_of('bk1')) / 'bkphoto1').unlink()
        server.backup(dest, '2026-12-23')
        self.assertTrue(any(os.path.exists(os.path.join(dest, 'photos', d, 'bkphoto1')) for d in uid))
        self.assertEqual(sorted(os.listdir(os.path.join(dest, 'db'))), ['app-2026-12-21.db', 'app-2026-12-22.db', 'app-2026-12-23.db'])
        # the same day twice replaces that day's file, without a leftover
        server.backup(dest, '2026-12-23')
        self.assertEqual(len(os.listdir(os.path.join(dest, 'db'))), 3)
        # a bad copy is refused: SQLite says it is damaged, or it has fewer users than the live database
        self.assertIsNone(server.check_copy('ok', 5, 5))
        self.assertIsNone(server.check_copy('ok', 6, 5))
        with self.assertRaises(RuntimeError):
            server.check_copy('page 3 is corrupt', 5, 5)
        with self.assertRaises(RuntimeError):
            server.check_copy('ok', 0, 5)
        # and when the check fails inside backup(), yesterday's good file is kept and no .part is left behind
        good = open(os.path.join(dest, 'db', 'app-2026-12-23.db'), 'rb').read()
        real = server.check_copy
        server.check_copy = lambda *a: real('damaged', 1, 1)
        try:
            with self.assertRaises(RuntimeError):
                server.backup(dest, '2026-12-23')
        finally:
            server.check_copy = real
        self.assertEqual(open(os.path.join(dest, 'db', 'app-2026-12-23.db'), 'rb').read(), good)
        self.assertEqual(sorted(os.listdir(os.path.join(dest, 'db'))), ['app-2026-12-21.db', 'app-2026-12-22.db', 'app-2026-12-23.db'])

    def photo_count(self):
        return sum(len([f for f in files if not f.endswith('.part')]) for _, _, files in os.walk(server.PHOTO_DIR))

    def uid_of(self, name):
        db = server.connect()
        try:
            return db.execute('SELECT id FROM users WHERE username = ?', (name,)).fetchone()[0]
        finally:
            db.close()

    def test_forcechange_cli(self):
        db = server.connect()
        salt, h = server.hash_password('longenough1')
        db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at) VALUES (?,?,?,?)', ('old1', salt, h, int(time.time())))
        db.commit()
        db.close()
        self.assertEqual(self.call('POST', '/api/login', {'username': 'old1', 'password': 'longenough1'})[1]['mustChange'], False)
        server.cli(['forcechange', 'OLD1'])
        s, d, _ = self.call('POST', '/api/login', {'username': 'old1', 'password': 'longenough1'})
        self.assertEqual((s, d['mustChange']), (200, True))
        self.assertEqual(self.call('POST', '/api/sync', {'cursor': 0, 'changes': []}, d['token'])[0], 403)
        with self.assertRaises(SystemExit):
            server.cli(['forcechange', 'nobody-here'])

    def test_account_identity(self):
        """The app tells a re-made account from the old one by id and creation time, not by name."""
        s, d, _ = self.call('POST', '/api/register', {'username': 'ident1', 'password': 'longenough1'})
        self.assertEqual(s, 201)
        self.assertIsInstance(d['id'], int); self.assertIsInstance(d['createdAt'], int)
        me = self.call('GET', '/api/me', token=d['token'])[1]
        self.assertEqual((me['id'], me['createdAt']), (d['id'], d['createdAt']))
        s, d2, _ = self.call('POST', '/api/login', {'username': 'ident1', 'password': 'longenough1'})
        self.assertEqual((d2['id'], d2['createdAt']), (d['id'], d['createdAt']))  # the same account, every time
        server.cli(['deluser', 'ident1'])
        s, d3, _ = self.call('POST', '/api/register', {'username': 'ident1', 'password': 'longenough1'})
        self.assertEqual(s, 201)
        self.assertTrue((d3['id'], d3['createdAt']) != (d['id'], d['createdAt']) or d3['id'] != d['id'] or d3['createdAt'] >= d['createdAt'])

    def test_coach_list(self):
        client, coach = self.token('cll1'), self.token('cl2c')
        self.assertEqual(self.call('GET', '/api/coaches')[0], 401)
        self.assertEqual(self.call('GET', '/api/coaches', token=client)[1], {'coaches': []})  # nobody is listed until someone is made a coach
        server.cli(['makecoach', 'CL2C'])
        self.assertEqual(self.call('GET', '/api/coaches', token=client)[1], {'coaches': ['cl2c']})
        self.assertEqual(self.call('GET', '/api/coaches', token=coach)[1], {'coaches': []})  # not offered to themselves
        # the list is a menu, not a permission: sharing by name still works with anyone, and a listed coach can be shared with
        self.assertEqual(self.call('POST', '/api/share', {'coach': 'cl2c'}, token=client)[0], 200)
        self.assertEqual(self.call('GET', '/api/coach/data?client=cll1', token=coach)[0], 200)
        # it shows in the admin list, and can be taken away
        _, adm, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        users = {u['username']: u for u in self.call('GET', '/api/admin/users', token=adm['token'])[1]['users']}
        self.assertTrue(users['cl2c']['isCoach'])
        self.assertFalse(users['cll1']['isCoach'])
        server.cli(['rmcoach', 'cl2c'])
        self.assertEqual(self.call('GET', '/api/coaches', token=client)[1], {'coaches': []})
        with self.assertRaises(SystemExit):
            server.cli(['makecoach', 'nobody-here'])

    def test_refused_post_does_not_desync(self):
        # a POST to an unknown path must still have its body read, or the next request on the connection is garbage
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        body = json.dumps({'username': 'yash', 'password': 'correct horse'})
        c.request('POST', '/nope/api/login', body, {'Content-Type': 'application/json'})
        r = c.getresponse(); r.read()
        self.assertEqual(r.status, 404)
        c.request('POST', '/api/login', body, {'Content-Type': 'application/json'})
        r = c.getresponse(); r.read()
        self.assertEqual(r.status, 200)
        c.close()

    # ───── sync ─────
    def token(self, name):
        if name not in getattr(self.__class__, '_tok', {}):
            self.__class__._tok = getattr(self.__class__, '_tok', {})
            db = server.connect()
            salt, h = server.hash_password('longenough1')
            db.execute('INSERT INTO users (username, pw_salt, pw_hash, created_at) VALUES (?,?,?,?)', (name, salt, h, int(time.time())))
            db.commit()
            db.close()
            s, d, _ = self.call('POST', '/api/login', {'username': name, 'password': 'longenough1'})
            self.assertEqual(s, 200)
            self.__class__._tok[name] = d['token']
        return self.__class__._tok[name]

    def sync(self, tok, changes=(), cursor=0):
        s, d, _ = self.call('POST', '/api/sync', {'cursor': cursor, 'changes': list(changes)}, token=tok)
        self.assertEqual(s, 200, d)
        return d

    @staticmethod
    def rec(uid, ts, tbl='workouts', **data):
        return {'uid': uid, 'tbl': tbl, 'data': data or {'n': 1}, 'updatedAt': ts, 'deleted': False}

    def test_sync_latest_edit_wins(self):
        t = self.token('sync1')
        now = int(time.time() * 1000)
        d = self.sync(t, [self.rec('a', now - 1000, n=1)])
        self.assertEqual(d['accepted'], ['a'])
        # an older edit from another device is refused and the newer version comes back
        d2 = self.sync(t, [self.rec('a', now - 5000, n=0)], cursor=d['cursor'])
        self.assertEqual(d2['accepted'], [])
        self.assertEqual([c['data'] for c in d2['changes']], [{'n': 1}])
        # an equal timestamp does not overwrite either
        self.assertEqual(self.sync(t, [self.rec('a', now - 1000, n=9)])['accepted'], [])
        # a newer edit wins and reaches a client that is behind
        self.assertEqual(self.sync(t, [self.rec('a', now - 500, n=2)])['accepted'], ['a'])
        d3 = self.sync(t, cursor=d['cursor'])
        self.assertEqual([c['data'] for c in d3['changes']], [{'n': 2}])
        # a client up to date gets nothing
        self.assertEqual(self.sync(t, cursor=d3['cursor'])['changes'], [])

    def test_sync_delete_is_a_tombstone(self):
        t = self.token('sync2')
        now = int(time.time() * 1000)
        c0 = self.sync(t, [self.rec('x', now - 3000)])['cursor']
        gone = {'uid': 'x', 'tbl': 'workouts', 'data': None, 'updatedAt': now - 2000, 'deleted': True}
        self.assertEqual(self.sync(t, [gone])['accepted'], ['x'])
        ch = self.sync(t, cursor=c0)['changes']
        self.assertEqual([(c['uid'], c['deleted'], c['data']) for c in ch], [('x', True, None)])
        # an older edit made offline cannot bring a deleted record back
        self.assertEqual(self.sync(t, [self.rec('x', now - 2500)])['accepted'], [])
        # a later edit can
        self.assertEqual(self.sync(t, [self.rec('x', now - 100)])['accepted'], ['x'])

    def test_sync_two_devices_converge(self):
        t = self.token('sync3')
        now = int(time.time() * 1000)
        a = self.sync(t, [self.rec('r1', now - 900, n='a'), self.rec('r2', now - 900, n='a')])
        b = self.sync(t, [self.rec('r1', now - 800, n='b'), self.rec('r3', now - 800, n='b')])
        self.assertEqual(sorted(b['accepted']), ['r1', 'r3'])
        a2 = self.sync(t, cursor=a['cursor'])
        got = {c['uid']: c['data']['n'] for c in a2['changes']}
        self.assertEqual(got, {'r1': 'b', 'r3': 'b'})
        full = {c['uid']: c['data']['n'] for c in self.sync(t, cursor=0)['changes']}
        self.assertEqual(full, {'r1': 'b', 'r2': 'a', 'r3': 'b'})

    def test_sync_paging(self):
        t = self.token('sync4')
        now = int(time.time() * 1000)
        total = server.SYNC_PAGE * 2 + 5
        for i in range(0, total, 500):
            self.sync(t, [self.rec('p%d' % j, now - 100, n=j) for j in range(i, min(i + 500, total))])
        seen, cursor, pages = set(), 0, 0
        while True:
            d = self.sync(t, cursor=cursor)
            pages += 1
            seen |= {c['uid'] for c in d['changes']}
            cursor = d['cursor']
            if not d['more']:
                break
            self.assertLess(pages, 20)
        self.assertEqual(len(seen), total)
        self.assertGreaterEqual(pages, 3)

    def test_sync_future_timestamp_is_clamped(self):
        t = self.token('sync5')
        now = int(time.time() * 1000)
        self.assertEqual(self.sync(t, [self.rec('f', now + 10 ** 12, n=1)])['accepted'], ['f'])
        # a clock far in the future must not freeze the record forever
        self.assertEqual(self.sync(t, [self.rec('f', now + server.FUTURE_SLACK_MS + 60000, n=2)])['accepted'], ['f'])
        stored = self.sync(t, cursor=0)['changes'][0]
        self.assertLessEqual(stored['updatedAt'], int(time.time() * 1000) + server.FUTURE_SLACK_MS)

    def test_sync_cursor_ahead_of_server_resets(self):
        t = self.token('sync-reset')
        now = int(time.time() * 1000)
        self.sync(t, [self.rec('ahead-1', now - 1000, n=1)])
        d = self.sync(t, cursor=10**6)
        self.assertTrue(d['reset'])
        self.assertIn('ahead-1', [c['uid'] for c in d['changes']])
        self.assertFalse(self.sync(t, cursor=0)['reset'])

    def test_coach_sharing(self):
        client, coach, other = self.token('cl1'), self.token('co1'), self.token('ot1')
        now = int(time.time() * 1000)
        self.sync(client, [self.rec('w1', now, tbl='bodyWeight', date='2026-01-01', kg=47), self.rec('n1', now, tbl='memories', text='private'),
                           self.rec('p1', now, tbl='pain', area='knee'), self.rec('f1', now - 1, tbl='foodLog', date='2026-01-01', kcal=500)])
        gone = {'uid': 'f1', 'tbl': 'foodLog', 'data': None, 'updatedAt': now, 'deleted': True}
        self.sync(client, [gone])
        # nothing is readable before the client shares
        self.assertEqual(self.call('GET', '/api/coach/data?client=cl1', token=coach)[0], 403)
        self.assertEqual(self.call('GET', '/api/coach/data?client=cl1')[0], 401)
        # only the client can grant; a coach cannot add themselves
        self.assertEqual(self.call('POST', '/api/share', {'client': 'cl1'}, token=coach)[0], 400)
        self.assertEqual(self.call('POST', '/api/share', {'coach': 'nobody-here'}, token=client)[0], 404)
        self.assertEqual(self.call('POST', '/api/share', {'coach': 'cl1'}, token=client)[0], 400)
        self.assertEqual(self.call('POST', '/api/share', {'coach': 'co1'}, token=client)[0], 200)
        self.assertEqual(self.call('POST', '/api/share', {'coach': 'co1'}, token=client)[0], 200)  # twice is fine
        self.assertEqual(self.call('GET', '/api/shares', token=client)[1], {'sharedWith': [{'name': 'co1', 'level': 'view'}], 'clients': []})
        self.assertEqual(self.call('GET', '/api/shares', token=coach)[1], {'sharedWith': [], 'clients': [{'name': 'cl1', 'level': 'view'}]})
        s, d, _ = self.call('GET', '/api/coach/data?client=cl1', token=coach)
        self.assertEqual(s, 200)
        self.assertEqual({r['uid'] for r in d['records']}, {'w1'})  # not the private tables, not the deleted row
        # someone else still cannot read it, and the coach cannot read a third person
        self.assertEqual(self.call('GET', '/api/coach/data?client=cl1', token=other)[0], 403)
        self.assertEqual(self.call('GET', '/api/coach/data?client=ot1', token=coach)[0], 403)
        # the client revokes
        self.assertEqual(self.call('POST', '/api/unshare', {'coach': 'co1'}, token=client)[0], 200)
        self.assertEqual(self.call('GET', '/api/coach/data?client=cl1', token=coach)[0], 403)
        # a coach can drop a client too
        self.call('POST', '/api/share', {'coach': 'co1'}, token=client)
        self.assertEqual(self.call('POST', '/api/unshare', {'client': 'cl1'}, token=coach)[0], 200)
        self.assertEqual(self.call('GET', '/api/shares', token=coach)[1]['clients'], [])

    def _managed(self, cl, co, settings=None, profile=True):
        """A client with settings (and a profile) who lets `co` manage."""
        c, k = self.token(cl), self.token(co)
        now = int(time.time() * 1000)
        recs = [self.rec('settings:1', now, tbl='settings', id=1, kcal=2100, p=170, c=220, f=60, waterGoal=3000, stepGoal=8000, **(settings or {}))]
        if profile:
            recs.append(self.rec('profile:1', now, tbl='profile', id=1, sex='female', goal='general_fitness', experience='beginner'))
        recs.append(self.rec('w1', now, tbl='bodyWeight', date='2026-01-01', kg=47))
        self.sync(c, recs)
        self.assertEqual(self.call('POST', '/api/share', {'coach': co, 'level': 'manage'}, token=c)[0], 200)
        return c, k

    def _doc(self, tok, uid):
        d = self.sync(tok)  # a fresh read of everything
        return next(r['data'] for r in d['changes'] if r['uid'] == uid and not r['deleted'])

    def test_coach_manage_and_log(self):
        c, k = self._managed('cm1', 'cmc1')
        # view-only coaches cannot set; a stranger cannot
        v = self.token('cmv1')
        self.call('POST', '/api/share', {'coach': 'cmv1'}, token=c)
        self.assertEqual(self.call('POST', '/api/coach/set', {'client': 'cm1', 'values': {'kcal': 1900}}, token=v)[0], 403)
        self.assertEqual(self.call('POST', '/api/coach/set', {'client': 'cm1', 'values': {'kcal': 1900}}, token=self.token('cms1'))[0], 403)
        self.assertEqual(self.call('GET', '/api/coach/data?client=cm1', token=k)[1]['level'], 'manage')
        today = time.strftime('%Y-%m-%d')
        s, d, _ = self.call('POST', '/api/coach/set', {'client': 'cm1', 'today': today, 'note': 'after our call', 'values': {'kcal': 2150, 'p': 100, 'goal': 'hypertrophy', 'goalKg': 60, 'goalDate': '2026-08-31'}}, token=k)
        self.assertEqual(s, 200, d)
        st = self._doc(c, 'settings:1')
        self.assertEqual((st['kcal'], st['p'], st['f']), (2150, 100, 60))  # untouched values stay
        self.assertEqual(st['history'][-1]['from'], today)  # counts from today only
        self.assertEqual(st['history'][0]['kcal'], 2100)  # earlier days keep theirs
        pr = self._doc(c, 'profile:1')
        self.assertEqual((pr['goal'], pr['goalChosen'], pr['sex']), ('hypertrophy', True, 'female'))
        g = self._doc(c, 'goal:coach-weight')
        self.assertEqual((g['kind'], g['targetValue'], g['targetDate'], g['startValue']), ('body_weight', 60.0, '2026-08-31', 47))
        # the log shows who, what, and the old values; the client sees the same log
        log = self.call('GET', '/api/changes', token=c)[1]['changes']
        self.assertEqual(len(log), 1)
        self.assertEqual((log[0]['by'], log[0]['kind'], log[0]['note']), ('cmc1', 'coach', 'after our call'))
        self.assertIn('Calories 2100 → 2150', log[0]['summary'])
        self.assertFalse(log[0]['canRevert'])  # the client cannot put it back
        mine = self.call('GET', '/api/changes?client=cm1', token=k)[1]
        self.assertTrue(mine['changes'][0]['canRevert'])
        # bad values are refused with a reason; nothing changes
        for bad in ({'kcal': 100}, {'kcal': 'lots'}, {'goal': 'bulk'}, {'goalKg': 5}, {'goalDate': 'soon'}, {'name': 'x'}, {}):
            s, d, _ = self.call('POST', '/api/coach/set', {'client': 'cm1', 'values': bad}, token=k)
            self.assertEqual(s, 400, bad)
        self.assertEqual(self.call('POST', '/api/coach/set', {'client': 'cm1', 'values': {'kcal': 2150}}, token=k)[0], 400)  # no change
        self.assertEqual(len(self.call('GET', '/api/changes', token=c)[1]['changes']), 1)
        # a sync from the client's device with an older copy does not undo it (the coach's edit is newer)
        self.sync(c, [self.rec('settings:1', int(time.time() * 1000) - 60000, tbl='settings', id=1, kcal=2100, p=170, c=220, f=60, waterGoal=3000, stepGoal=8000)])
        self.assertEqual(self._doc(c, 'settings:1')['kcal'], 2150)

    def test_coach_revert(self):
        c, k = self._managed('cr1', 'crc1')
        today = time.strftime('%Y-%m-%d')
        self.call('POST', '/api/coach/set', {'client': 'cr1', 'today': today, 'values': {'kcal': 2000}}, token=k)
        self.call('POST', '/api/coach/set', {'client': 'cr1', 'today': today, 'values': {'stepGoal': 10000}}, token=k)
        log = self.call('GET', '/api/changes?client=cr1', token=k)[1]['changes']
        first, second = log[1], log[0]
        self.assertTrue(first['canRevert'] and second['canRevert'])
        # put the calorie change back
        s, d, _ = self.call('POST', '/api/coach/revert', {'client': 'cr1', 'today': today, 'id': first['id']}, token=k)
        self.assertEqual(s, 200, d)
        st = self._doc(c, 'settings:1')
        self.assertEqual((st['kcal'], st['stepGoal']), (2100, 10000))  # only that change was put back
        log = self.call('GET', '/api/changes?client=cr1', token=k)[1]['changes']
        self.assertEqual(log[0]['kind'], 'revert'); self.assertEqual(log[0]['revertOf'], first['id'])
        old = next(x for x in log if x['id'] == first['id'])
        self.assertEqual(old['revertedBy'], 'crc1'); self.assertFalse(old['canRevert'])
        # it cannot be put back twice; a change whose values have moved on cannot be put back either
        self.assertEqual(self.call('POST', '/api/coach/revert', {'client': 'cr1', 'id': first['id']}, token=k)[0], 404)
        self.call('POST', '/api/coach/set', {'client': 'cr1', 'today': today, 'values': {'stepGoal': 12000}}, token=k)
        self.assertEqual(self.call('POST', '/api/coach/revert', {'client': 'cr1', 'id': second['id']}, token=k)[0], 409)
        # a stranger cannot put anything back
        self.assertEqual(self.call('POST', '/api/coach/revert', {'client': 'cr1', 'id': second['id']}, token=self.token('crs1'))[0], 403)

    def test_own_changes_are_logged_and_coached_flag(self):
        c, k = self._managed('co2', 'coc2')
        d = self.sync(c)
        self.assertEqual(d['coachedBy'], ['coc2'])
        now = int(time.time() * 1000)
        self.sync(c, [self.rec('settings:1', now + 5, tbl='settings', id=1, kcal=1800, p=170, c=220, f=60, waterGoal=3000, stepGoal=8000)])
        self.sync(c, [self.rec('profile:1', now + 6, tbl='profile', id=1, sex='female', goal='fat_loss', experience='beginner')])
        log = self.call('GET', '/api/changes', token=c)[1]['changes']
        self.assertEqual([(x['by'], x['kind']) for x in log], [('co2', 'self'), ('co2', 'self')])
        self.assertIn('Calories 2100 → 1800', log[1]['summary']); self.assertIn('Goal general_fitness → fat_loss', log[0]['summary'])
        # an unrelated edit (a food row, a weigh-in) is not in the log
        self.sync(c, [self.rec('f9', now + 7, tbl='foodLog', date='2026-01-01', kcal=300), self.rec('w2', now + 8, tbl='bodyWeight', date='2026-01-02', kg=47.2)])
        self.assertEqual(len(self.call('GET', '/api/changes', token=c)[1]['changes']), 2)
        # stopping the share removes the lock
        self.call('POST', '/api/unshare', {'coach': 'coc2'}, token=c)
        self.assertEqual(self.sync(c)['coachedBy'], [])
        # a client with no profile: the coach is told to ask for one, and nothing is half-applied
        c3, k3 = self._managed('co3', 'coc3', profile=False)
        s, d, _ = self.call('POST', '/api/coach/set', {'client': 'co3', 'values': {'kcal': 2000, 'goal': 'fat_loss'}}, token=k3)
        self.assertEqual(s, 400); self.assertIn('profile', d['error'])
        self.assertEqual(self._doc(c3, 'settings:1')['kcal'], 2100)

    def test_view_to_manage_and_back(self):
        c, k = self._managed('cv1', 'cvc1')
        self.call('POST', '/api/share', {'coach': 'cvc1'}, token=c)  # sharing again with the default level drops it to view
        self.assertEqual(self.call('GET', '/api/shares', token=c)[1]['sharedWith'], [{'name': 'cvc1', 'level': 'view'}])
        self.assertEqual(self.call('POST', '/api/coach/set', {'client': 'cv1', 'values': {'kcal': 1900}}, token=k)[0], 403)

    def test_sync_users_are_isolated(self):
        a, b = self.token('sync6'), self.token('sync7')
        now = int(time.time() * 1000)
        self.sync(a, [self.rec('same', now - 10, n='mine')])
        self.assertEqual(self.sync(b, cursor=0)['changes'], [])
        self.assertEqual(self.sync(b, [self.rec('same', now - 20, n='theirs')])['accepted'], ['same'])  # not blocked by a's older/newer copy
        self.assertEqual(self.sync(a, cursor=0)['changes'][0]['data'], {'n': 'mine'})

    def test_sync_bad_input(self):
        t = self.token('sync8')
        now = int(time.time() * 1000)
        self.assertEqual(self.call('POST', '/api/sync', {'cursor': 0, 'changes': []})[0], 401)
        bad = [
            {'cursor': -1, 'changes': []},
            {'cursor': 'x', 'changes': []},
            {'cursor': 0, 'changes': 'no'},
            {'cursor': 0, 'changes': [self.rec('a', now, tbl='users')]},
            {'cursor': 0, 'changes': [self.rec('a', now, tbl='syncTombstones')]},
            {'cursor': 0, 'changes': [{'uid': '', 'tbl': 'workouts', 'data': {}, 'updatedAt': now}]},
            {'cursor': 0, 'changes': [{'uid': 'a', 'tbl': 'workouts', 'data': 'str', 'updatedAt': now}]},
            {'cursor': 0, 'changes': [{'uid': 'a', 'tbl': 'workouts', 'data': {}, 'updatedAt': 'now'}]},
            {'cursor': 0, 'changes': [{'uid': 'a', 'tbl': 'workouts', 'data': {}, 'updatedAt': True}]},
            {'cursor': 0, 'changes': [self.rec('a', now, n='x' * (server.MAX_RECORD + 1))]},
            {'cursor': 0, 'changes': [self.rec('a%d' % i, now) for i in range(server.SYNC_MAX_CHANGES + 1)]},
        ]
        for body in bad:
            self.assertEqual(self.call('POST', '/api/sync', body, token=t)[0], 400, str(body)[:80])
        # one bad record rejects the whole batch: nothing is half-applied
        self.call('POST', '/api/sync', {'cursor': 0, 'changes': [self.rec('ok', now), self.rec('bad', now, tbl='nope')]}, token=t)
        self.assertEqual(self.sync(t, cursor=0)['changes'], [])

    def put(self, name, data, token=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('PUT', '/api/photo/' + name, data, {'Authorization': 'Bearer ' + token} if token else {})
        r = c.getresponse()
        body = json.loads(r.read())
        c.close()
        return r.status, body

    def get_photo(self, name, token=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', '/api/photo/' + name, headers={'Authorization': 'Bearer ' + token} if token else {})
        r = c.getresponse()
        body = r.read()
        c.close()
        return r.status, body

    def test_photos(self):
        a, b = self.token('ph1'), self.token('ph2')
        jpg = b'\xff\xd8\xff\xe0' + b'x' * 1000
        self.assertEqual(self.put('abc123', jpg)[0], 401)  # not signed in
        self.assertEqual(self.put('abc123', jpg, a), (200, {'ok': True, 'existed': False}))
        self.assertEqual(self.put('abc123', b'\xff\xd8\xff\xe0' + b'y' * 10, a), (200, {'ok': True, 'existed': True}))  # same name: kept as it was
        self.assertEqual(self.get_photo('abc123', a), (200, jpg))
        self.assertEqual(self.get_photo('abc123')[0], 401)
        self.assertEqual(self.get_photo('abc123', b)[0], 404)  # another account cannot see it
        self.assertEqual(self.put('abc123', jpg, b)[0], 200)  # and the same name there is its own file
        self.assertEqual(self.put('notjpg', b'GIF89a....', a)[0], 400)
        self.assertEqual(self.put('..%2f..%2fx', jpg, a)[0], 404)
        self.assertEqual(self.put('a.b', jpg, a)[0], 404)
        self.assertEqual(self.get_photo('..%2fapp.db', a)[0], 404)
        # the record syncs like any other; deleting it removes the file
        now = int(time.time() * 1000)
        self.assertEqual(self.sync(a, [self.rec('abc123', now - 50, tbl='photos', date='2026-01-01', pose='front')])['accepted'], ['abc123'])
        self.assertEqual(self.get_photo('abc123', a)[0], 200)
        d = self.call('POST', '/api/sync', {'cursor': 0, 'changes': [{'uid': 'abc123', 'tbl': 'photos', 'data': None, 'updatedAt': now, 'deleted': True}]}, token=a)[1]
        self.assertEqual(d['accepted'], ['abc123'])
        self.assertEqual(self.get_photo('abc123', a)[0], 404)
        self.assertEqual(self.get_photo('abc123', b)[0], 200)  # b's own copy is untouched

    def test_photo_limits(self):
        t = self.token('ph3')
        old = server.MAX_PHOTO, server.PHOTO_QUOTA
        try:
            server.MAX_PHOTO, server.PHOTO_QUOTA = 2000, 2500
            jpg = b'\xff\xd8\xff' + b'x' * 1200
            self.assertEqual(self.put('one', jpg, t)[0], 200)
            self.assertEqual(self.put('two', b'\xff\xd8\xff' + b'x' * 3000, t)[0], 413)  # a single photo too large
            self.assertEqual(self.put('two', jpg, t)[0], 200)
            s, body = self.put('three', jpg, t)  # past the account's quota
            self.assertEqual(s, 413)
            self.assertIn('full', body['error'])
        finally:
            server.MAX_PHOTO, server.PHOTO_QUOTA = old

    def test_visit_counter_and_gzip(self):
        h = lambda **k: {'vid': 'abcd1234efgh', 'event': 'visit', 'tz': 'Asia/Kolkata', 'lang': 'en-IN', 'device': 'mobile', 'src': 'ig_story', **k}
        self.assertEqual(self.call('POST', '/api/hit', h())[0], 200)
        self.assertEqual(self.call('POST', '/api/hit', h())[0], 200)  # the same visitor on the same day is one
        self.call('POST', '/api/hit', h(vid='zzzz9999yyyy', tz='Europe/London', device='desktop', src='', ig=True))
        self.call('POST', '/api/hit', h(event='guest'))
        self.call('POST', '/api/hit', h(event='contact'))
        self.assertEqual(self.call('POST', '/api/hit', h(event='nope'))[0], 400)
        self.assertEqual(self.call('POST', '/api/hit', h(vid='x'))[0], 400)
        self.assertEqual(self.call('POST', '/api/hit', h(vid='odd-values-1', tz='<script>', src='A B'))[0], 200)  # odd values are dropped, not stored
        db = server.connect()
        self.assertEqual(db.execute("SELECT COUNT(*) FROM hits WHERE tz LIKE '%<%' OR src LIKE '% %'").fetchone()[0], 0)
        self.assertEqual({r[0] for r in db.execute('SELECT name FROM pragma_table_info("hits")')} & {'ip', 'address'}, set())  # no address is kept
        db.close()
        s, d, _ = self.call('GET', '/api/visitors')  # the one public number: no sign-in, nothing else in it
        self.assertEqual((s, d), (200, {'visitors': 3}))
        # only an admin reads the numbers
        self.assertEqual(self.call('GET', '/api/admin/stats')[0], 401)
        _, u, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        self.assertEqual(self.call('GET', '/api/admin/stats', token=u['token'])[0], 403)
        _, a, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        s, d, _ = self.call('GET', '/api/admin/stats', token=a['token'])
        self.assertEqual(s, 200)
        self.assertEqual((d['totals']['visit'], d['totals']['guest'], d['totals']['contact'], d['totals']['instagramBrowser']), (3, 1, 1, 1))
        self.assertEqual(dict(map(tuple, d['byTimezone'])), {'Asia/Kolkata': 1, 'Europe/London': 1, '': 1})
        # the app is sent gzipped to a browser that accepts it, plain to one that does not
        for enc, expect in (('gzip, br', 'gzip'), ('', None)):
            c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
            c.request('GET', '/assets/a.js', headers={'Accept-Encoding': enc})
            r = c.getresponse()
            body = r.read()
            c.close()
            self.assertEqual(r.getheader('Content-Encoding'), expect)
            self.assertEqual(__import__('gzip').decompress(body) if expect else body, b'x=1')

    def test_last_seen(self):
        _, u, _ = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})  # signing in alone is not "seen"
        def seen():
            c = server.connect(); r = c.execute("SELECT last_seen FROM users WHERE username = 'yash'").fetchone()[0]; c.close(); return r
        before = seen()
        self.call('GET', '/api/me', token=u['token'])  # any signed-in request counts
        first = seen()
        self.assertIsNotNone(first)
        c = server.connect(); c.execute("UPDATE users SET last_seen = ? WHERE username = 'yash'", (int(time.time()) - 3600,)); c.commit(); c.close()
        self.call('GET', '/api/me', token=u['token'])
        self.assertGreater(seen(), int(time.time()) - 60)  # an hour old: refreshed
        stamp = seen()
        self.call('GET', '/api/me', token=u['token'])
        self.assertEqual(seen(), stamp)  # fresh: no write on every request
        _, a, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        users = {x['username']: x for x in self.call('GET', '/api/admin/users', token=a['token'])[1]['users']}
        self.assertEqual(users['yash']['lastSeen'], stamp)
        self.assertIn('lastLogged', users['yash'])  # the newest record they saved (None if they have saved nothing), in seconds
        self.assertTrue(users['yash']['lastLogged'] is None or users['yash']['lastLogged'] < 10 ** 11)

    def test_admin_emails_the_login(self):
        _, a, _ = self.call('POST', '/api/login', {'username': 'admin', 'password': os.environ['ADMIN_PASSWORD']})
        tok = a['token']
        add = lambda body: self.call('POST', '/api/admin/users', body, tok)
        self.assertFalse(self.call('GET', '/api/admin/users', token=tok)[1]['mail'])  # not set up: the option is not offered
        self.assertEqual(add({'username': 'm1@example.com', 'email': True})[0], 400)
        sent, old = [], (server.SMTP_USER, server.SMTP_PASSWORD, server.send_mail, server.APP_URL)
        server.SMTP_USER, server.SMTP_PASSWORD, server.APP_URL = 'me@example.com', 'x', 'https://app.example/'
        server.send_mail = lambda to, subject, body: sent.append((to, subject, body))
        try:
            self.assertTrue(self.call('GET', '/api/admin/users', token=tok)[1]['mail'])
            s, d, _ = add({'username': 'M1@Example.com', 'email': True})  # no password given: one is made
            self.assertEqual((s, d['emailed'], d['username']), (201, True, 'm1@example.com'))
            self.assertGreaterEqual(len(d['password']), server.MIN_PASSWORD)
            self.assertEqual(sent[0][0], 'm1@example.com')
            for part in (d['password'], 'm1@example.com', 'https://app.example/'):
                self.assertIn(part, sent[0][2])
            _, u, _ = self.call('POST', '/api/login', {'username': 'm1@example.com', 'password': d['password']})
            self.assertTrue(u['mustChange'])  # still has to choose their own
            self.assertEqual(add({'username': 'plainname', 'email': True})[0], 400)  # nowhere to send it
            # the email fails: the account exists and the admin is given the password
            def boom(*_): raise OSError('smtp down')
            server.send_mail = boom
            s, d, _ = add({'username': 'm2@example.com', 'email': True})
            self.assertEqual((s, d['emailed']), (201, False))
            self.assertIn('smtp down', d['emailError'])
            self.assertEqual(self.call('POST', '/api/login', {'username': 'm2@example.com', 'password': d['password']})[0], 200)
            # without the box ticked nothing is sent and the password is not echoed back
            sent.clear(); server.send_mail = lambda *x: sent.append(x)
            s, d, _ = add({'username': 'm3@example.com', 'password': 'temp-pass-3'})
            self.assertEqual((s, d, sent), (201, {'ok': True, 'username': 'm3@example.com'}, []))
        finally:
            server.SMTP_USER, server.SMTP_PASSWORD, server.send_mail, server.APP_URL = old

    def test_zz_throttle(self):
        for _ in range(server.MAX_FAILS):
            self.call('POST', '/api/login', {'username': 'yash', 'password': 'bad'})
        s, _, r = self.call('POST', '/api/login', {'username': 'yash', 'password': 'correct horse'})
        self.assertEqual(s, 429)


if __name__ == '__main__':
    unittest.main(verbosity=2)
