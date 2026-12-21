#!/usr/bin/env python3
"""One-off: load a tracker backup (.json from Progress > Data) into the server database for one user.
Same rule as sync: a row is written only if the server has no row with that uid, or an older one. Run: import-backup.py <db> <photo_dir> <user> <backup.json> [--apply]"""
import base64, json, os, random, re, sqlite3, sys, time

db_path, photo_dir, user, path = sys.argv[1:5]
apply = '--apply' in sys.argv
NATURAL = {'water': 'date', 'settings': 'id', 'profile': 'id', 'reports': 'weekStart', 'kv': 'key', 'sleep': 'date'}
KEEP_ID = {'customExercises', 'customFoods'}
TABLES = ['workouts', 'foodLog', 'customFoods', 'customExercises', 'routines', 'bodyWeight', 'measurements', 'activity', 'goals', 'events', 'pain',
          'memories', 'supplements', 'water', 'settings', 'profile', 'reports', 'kv', 'sleep', 'photos']
d = json.load(open(path))
assert d.get('_app') == 'gym-food-tracker', 'not a tracker backup'

# 1. small custom ids clash across devices: give them unique ids and rewrite every reference (same as uniqueCustomIds in db.ts)
remap = {}
for name, pre in (('customExercises', 'custom:'), ('customFoods', 'custom-')):
    for r in d.get(name, []):
        if isinstance(r.get('id'), int) and r['id'] < 1e9:
            nid = int(1e9 + random.random() * 9e12)
            remap[f"{pre}{r['id']}"] = f"{pre}{nid}"
            r['id'] = nid
swap = lambda text: re.sub(r'"(custom[:-]\d+)"', lambda m: '"%s"' % remap.get(m.group(1), m.group(1)), text)
for name in ('workouts', 'routines', 'goals', 'pain', 'foodLog', 'kv'):
    d[name] = [json.loads(swap(json.dumps(r))) for r in d.get(name, [])]

db = sqlite3.connect(db_path, timeout=30)
db.row_factory = sqlite3.Row
uid_user = db.execute('SELECT id FROM users WHERE username = ?', (user,)).fetchone()['id']
now = int(time.time() * 1000)
counts, skipped, photos = {}, {}, []
if apply:
    db.execute('BEGIN IMMEDIATE')
seq = db.execute('SELECT COALESCE(MAX(seq), 0) FROM records WHERE user_id = ?', (uid_user,)).fetchone()[0]

def put(uid, tbl, blob, ts, deleted=0):
    global seq
    seq += 1
    if apply:
        db.execute('INSERT OR REPLACE INTO records (user_id, uid, tbl, data, updated_at, deleted, seq) VALUES (?,?,?,?,?,?,?)', (uid_user, uid, tbl, blob, ts, deleted, seq))

for tbl in TABLES:
    for r in d.get(tbl, []):
        r = dict(r)
        uid, ts = r.pop('uid'), r.pop('updatedAt')
        blob_img = r.pop('blob', None) if tbl == 'photos' else None
        if not NATURAL.get(tbl) and tbl not in KEEP_ID:
            r.pop('id', None)  # local auto-increment ids mean nothing on another device
        row = db.execute('SELECT updated_at FROM records WHERE user_id = ? AND uid = ?', (uid_user, uid)).fetchone()
        if row is not None and ts <= row['updated_at']:
            skipped[tbl] = skipped.get(tbl, 0) + 1
            continue
        if tbl == 'photos':
            jpeg = base64.b64decode(blob_img.split(',', 1)[1])
            assert jpeg.startswith(b'\xff\xd8\xff'), 'photo %s is not a JPEG' % uid
            photos.append((uid, jpeg))
        put(uid, tbl, json.dumps(r, separators=(',', ':')), ts)
        counts[tbl] = counts.get(tbl, 0) + 1

# 2. entries already on the server that point at the old small ids now point at the new ones (edited "now", so devices pick them up)
relinked = 0
for r in db.execute("SELECT uid, tbl, data FROM records WHERE user_id = ? AND deleted = 0 AND tbl IN ('foodLog','workouts','routines','goals','pain','kv')", (uid_user,)).fetchall():
    new = swap(r['data'])
    if new != r['data']:
        relinked += 1
        put(r['uid'], r['tbl'], new, now)

# 3. the placeholder plan made when a fresh device first opened is replaced by your real plan from the backup
seed = db.execute("SELECT updated_at FROM records WHERE user_id = ? AND uid = 'seed:v-taper' AND deleted = 0", (uid_user,)).fetchone()
dropped_seed = bool(seed and d.get('routines'))
if dropped_seed:
    put('seed:v-taper', 'routines', None, now, 1)

if apply:
    pdir = os.path.join(photo_dir, str(uid_user))
    os.makedirs(pdir, exist_ok=True)
    for uid, jpeg in photos:
        f = os.path.join(pdir, uid)
        if not os.path.isfile(f):
            open(f + '.part', 'wb').write(jpeg)
            os.replace(f + '.part', f)
    db.commit()
print('APPLIED' if apply else 'DRY RUN (nothing written)')
print('written:', counts, '| total', sum(counts.values()))
print('already on the server and newer or equal (kept):', skipped)
print('photo files:', len(photos), '| links updated on existing server rows:', relinked, '| placeholder plan removed:', dropped_seed, '| ids made unique:', len(remap))
