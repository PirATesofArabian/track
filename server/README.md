# Pi server

Python 3 standard library and SQLite only. Nothing to install on Raspberry Pi OS.

```sh
npm run build                                   # builds ../dist, which the server also serves
python3 server/server.py serve                  # http://0.0.0.0:8787
```

**First start creates an admin** called `admin` if there is none, with a random password printed once (set `ADMIN_PASSWORD` to choose it). Change it with `python3 server/server.py passwd admin`.
If a user called `admin` already exists, it becomes the admin and its password is not touched.

## Set up on a new Pi

The Pi only needs Python 3. Build the app on your computer (it needs Node), then copy it over.

```sh
# on your computer, in the project folder
npm install && npm run build
ssh pi@PI_ADDRESS 'mkdir -p ~/gym-food-tracker'
rsync -az --delete --exclude 'data/' --exclude '__pycache__/' server dist pi@PI_ADDRESS:~/gym-food-tracker/

# on the Pi
cd ~/gym-food-tracker
ADMIN_PASSWORD='choose one' python3 server/server.py serve   # first start creates the admin; Ctrl+C once it is running
sudo cp server/tracker.service /etc/systemd/system/          # edit User and the two paths first if yours differ
sudo systemctl enable --now tracker
systemctl is-active tracker
```

Then open `http://PI_ADDRESS:8787`, create your account, and sign in on each device (Account tab).
To update later, build and run the same `rsync` again. Restart (`sudo systemctl restart tracker`) only if `server.py` changed. `data/` (the database) is never copied or committed; back it up by copying `server/data/`.

Commands: `users` (A marks admins; shows last login), `adduser NAME`, `passwd NAME` (signs that user out everywhere), `deluser NAME`, `makeadmin NAME`, `rmadmin NAME`, `makecoach NAME`, `rmcoach NAME` (people listed as coaches are what clients see in the My coach dropdown; `users` shows C for them). The last admin can't be deleted or demoted.
To run it at boot, edit and install `tracker.service` (instructions at the top of the file).
Tests: `python3 server/test_server.py`.

**Nightly backup:** `python3 server/server.py backup` copies the database (every user, in one consistent file) to `BACKUP_DIR/db/app-YYYY-MM-DD.db` and mirrors every photo to `BACKUP_DIR/photos/<account id>/`. It checks the copy and keeps the previous good one if the check fails. It never deletes anything from `BACKUP_DIR`. Install the nightly (midnight) run:
```
sudo cp server/tracker-backup.service server/tracker-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now tracker-backup.timer
```
Edit the `Environment=` line of `tracker-backup.service` (the `DB`, `PHOTO_DIR` and `BACKUP_DIR` paths) for your setup. Run it by hand with `sudo systemctl start tracker-backup.service`, and read the result with `journalctl -u tracker-backup.service`. The backup is on the same disk as the data: also copy `BACKUP_DIR` somewhere else.
**Restore:** stop the tracker, copy a day's `app-….db` over the live database file (delete its `-wal` and `-shm` files first), copy `photos/` back into `PHOTO_DIR`, start the tracker.

- **Anyone who can reach the server can create an account** (10 attempts an hour per address). A name that is taken is refused with a message to contact the admin (`ADMIN_CONTACT` sets the wording), and never changes the existing account. Set `SIGNUP=0` to close sign-up, then only `adduser` creates accounts.
- **Admins** see the user list in the app (Account → Users): joined, last login, devices signed in, and who still has a temporary password. They can **add a user** there (`POST /api/admin/users {username, password}`, admin only, works with `SIGNUP=0`). The new user must choose their own password at first sign-in: until `POST /api/password {current, new}` succeeds, every call except sign-in, `/api/me`, sign-out and the password change answers 403 `{mustChange: true}`. `adduser` on the Pi does the same. Choosing a password signs out the user's other devices. `GET /api/health` also says whether sign-up is open (`signup`). Password resets (`passwd`) and deletions are done on the Pi; a reset does not force a change.
- Accounts don't see each other's data. Each account's synced records are stored in the `records` table (JSON per record), keyed by account.
- Passwords are stored as scrypt hashes. Session tokens are random, only their SHA-256 is stored, and they last 30 days.
- After 5 wrong passwords in 15 minutes from one address for one name, login is refused for the rest of the window.
- **It speaks plain HTTP.** Use it over Tailscale (encrypted) or your home network. Don't expose port 8787 itself to the internet (no router port forwarding). For HTTPS use `tailscale serve` or Funnel (below), or a reverse proxy.
- Settings (environment): `HOST`, `PORT`, `DB`, `STATIC`, and `CORS_ORIGIN` if the app is hosted somewhere else (for example Netlify) and signs in cross-origin. Over HTTPS Netlify to an `http://` Pi address, browsers block the request, so serve the app from the Pi instead.
- **Photos:** a photo's record (`photos` table: date, pose) syncs like any other, without the image. The JPEG is a separate file: `PUT /api/photo/<uid>` stores it (JPEG only, up to 10 MB, never overwrites an existing one) and `GET /api/photo/<uid>` returns it, both only for the signed-in account. Files live in `server/data/photos/<account id>/` (set `PHOTO_DIR` to move them) with a quota of 500 MB per account (`PHOTO_QUOTA_MB`). Deleting a photo in the app removes its file; deleting a user removes theirs. Back up `server/data/` to keep them.
- **Sharing with a coach:** the client grants a coach by username (`POST /api/share {coach, level}`, level `view` or `manage`), either side removes it (`POST /api/unshare {coach}` or `{client}`), `GET /api/shares` lists both directions with levels, and `GET /api/coach/data?client=NAME` returns that client's records, read-only, only while a share exists. Only the tables in `COACH_TABLES` are returned. With `manage`, the coach can `POST /api/coach/set {client, values, note, today}` (goal, kcal, p, c, f, waterGoal, stepGoal, goalKg, goalDate; each checked against `LIMITS`) and `POST /api/coach/revert {client, id}`; both write the client's records as new edits and add to the log (`GET /api/changes`, or `?client=NAME` for a coach). `/api/sync` replies with `coachedBy`, the coaches who have `manage`. The log only holds goal, targets and weight goal. An old database gets the new columns and table the first time the server starts.
- **Letting other people reach it from outside your home:** the server is plain HTTP, so put something in front of it that adds HTTPS. Two ways that need no website of your own: Tailscale (invite a client to your tailnet, or share the Pi with them, and they open the Pi's `100.x` address; only invited people can reach it, **not tried on this Pi**) or Tailscale Funnel (a public `https://…ts.net` address for the Pi).
  - **Funnel on this Pi (tried):** `sudo tailscale funnel --bg 8787` gave `https://knight-pi-1.tail7b2d3d.ts.net/`, and the app loaded from it in a browser. It needs MagicDNS and HTTPS on the tailnet (both were on). Turn it off with `sudo tailscale funnel --https=443 off`; `tailscale funnel status` shows the state. Whether it comes back after the Pi reboots was not checked. The tracker itself still listens on plain HTTP on port 8787 on the home network.
  - **Set `SIGNUP=0`** (done on this Pi, in `tracker.service`) and create each client with `adduser`, because anyone who finds the address could otherwise create accounts.
  - **Admin accounts are refused on the public address.** Requests through Funnel carry a `Tailscale-Funnel-Request` header; for those the server will not sign an admin in (it says so before checking the password) and does not accept an admin's session. Use the Pi's own address (`http://192.168.1.13:8787`) or Tailscale for admin work. `ADMIN_PRIVATE_ONLY=0` turns this off.
  - **Every request appears to come from `127.0.0.1`** behind the proxy, so the wrong-password limit is per username, not per person: five wrong tries on a name (for example `admin`) lock that name for 15 minutes for everyone, including its owner. Fixed: the limit now uses the visitor address Funnel forwards in `X-Forwarded-For`, so one person's wrong guesses do not lock a name for everyone.
- API: `POST /api/login`, `POST /api/register`, `POST /api/logout`, `GET /api/me`, `GET /api/admin/users` (admin), `GET /api/health`, `POST /api/sync`, `PUT|GET /api/photo/<uid>`, `POST /api/share`, `POST /api/unshare`, `GET /api/shares`, `GET /api/coach/data`, `POST /api/coach/set`, `POST /api/coach/revert`, `GET /api/changes`.
- **Sync** (`POST /api/sync`, signed in): send `{cursor, changes:[{uid, tbl, data, updatedAt, deleted}]}`. A change is kept only if its `updatedAt` is strictly newer than the stored one (latest edit wins); the reply has `changes` newer than your `cursor` (plus the server's copy of any you sent that lost), a new `cursor`, and `more` if there is another page. Deletes are stored as tombstones. Edit times more than 2 minutes in the future are clamped. Tables are limited to a fixed list.

## Visit counts and compression
- `POST /api/hit` (no sign-in) stores one row per day, random visitor id and event (`visit`, `guest`, `contact`) in the `hits` table with the time zone, language, phone or computer, the `?src=` tag, and whether the app was installed or opened inside Instagram. No address is stored. 120 per hour per address.
- `GET /api/admin/stats` (admin only, so only from the Pi's own address, not Funnel) returns the 30-day totals. It is shown in the app under Admin tools, Users.
- Static files are sent gzipped when the browser accepts it, compressed once per file version and kept in memory.

## Emailing a new user's login
Set `SMTP_USER` (the sending address), `SMTP_PASSWORD` (for Gmail, an app password), `APP_URL` (the address put in the email) and optionally `SMTP_HOST` (default smtp.gmail.com), `SMTP_PORT` (default 465, SSL) and `MAIL_FROM`. Keep them in a root-only file and load it with `EnvironmentFile=-/etc/tracker-mail.env` in the unit. Without `SMTP_USER` and `SMTP_PASSWORD` the option is not shown. `POST /api/admin/users` with `"email": true` and an email-address username makes the account (with a generated password if none is given) and sends the login; if sending fails the account still exists and the response carries `emailError` and the password.
