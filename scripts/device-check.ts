// Run: npx tsx scripts/device-check.ts   (needs fake-indexeddb and tsx)
// One browser, two accounts. Data on the device must only ever go to the account it belongs to.
import 'fake-indexeddb/auto'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const store = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } })
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'test', onLine: true }, configurable: true })

const PORT = 19500 + Math.floor(Math.random() * 400)
const base = `http://127.0.0.1:${PORT}`
const dir = mkdtempSync(join(tmpdir(), 'device-check-'))
const srv = spawn('python3', ['server/server.py', 'serve'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB: join(dir, 'a.db'), ADMIN_PASSWORD: 'admin-pass-123', STATIC: dir }, stdio: 'ignore' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const post = async (path: string, body: object, token?: string) => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
  return { status: r.status, body: (await r.json()) as Record<string, any> }
}
const ok = (m: string) => console.log('  ok  ' + m)

async function main() {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/api/health')).ok) break } catch { /* not up yet */ } await sleep(100) }
  for (const n of ['yash', 'test', 'anu']) assert.equal((await post('/api/register', { username: n, password: 'longenough1' })).status, 201)
  const { db } = await import('../src/lib/db')
  const { syncNow, signOutSafely } = await import('../src/lib/sync')
  const acc = await import('../src/lib/account')
  const dev = await import('../src/lib/device')
  const serverCount = async (n: string) => { const t = (await post('/api/login', { username: n, password: 'longenough1' })).body.token; return (await post('/api/sync', { cursor: 0, changes: [] }, t)).body.changes.filter((c: any) => !String(c.uid).startsWith('seed:')).length }

  // 1. yash signs in on a fresh device and logs things
  const y = await acc.authenticate('login', base, 'yash', 'longenough1')
  assert.equal(await dev.takeover(y), null, 'a fresh device is free for anyone')
  await db.bodyWeight.add({ date: '2026-01-05', kg: 80 }); await db.foodLog.add({ date: '2026-01-05', meal: 'Lunch', name: 'Dal', qty: 1, serving: '1', kcal: 200, p: 10, c: 30, f: 5 } as any)
  await syncNow()
  assert.equal(await serverCount('yash'), 2)
  assert.equal(acc.deviceOwner()?.user, 'yash')
  ok('yash signs in, logs 2 things, they reach yash')

  // 2. yash signs out; test signs in on the same browser
  await signOutSafely()
  assert.equal(acc.getAccount(), null)
  const t = await acc.authenticate('login', base, 'test', 'longenough1', 'client', false)
  assert.equal(acc.getAccount(), null, 'not signed in yet: the question comes first')
  const clash = await dev.takeover(t)
  assert.ok(clash && clash.from === 'yash' && clash.hasData && clash.unsent === 0, 'the device is known to hold yash\'s data')
  ok('test signing in is stopped and told the device holds yash\'s data')

  // 3. even if the sign-in screen were skipped, nothing goes to test
  acc.startSession(t)
  await syncNow()
  assert.equal(await serverCount('test'), 0, 'nothing of yash\'s reached test')
  assert.equal(acc.deviceOwner()?.user, 'yash')
  await signOutSafely()
  ok('with the question skipped, sync still refuses to send yash\'s data to test')

  // 4. test agrees to clear the device: it is empty, and test starts clean
  const t2 = await acc.authenticate('login', base, 'test', 'longenough1', 'client', false) // a fresh sign-in: step 3 ended the earlier session
  await dev.handOver(t2)
  acc.startSession(t2)
  assert.equal((await db.bodyWeight.count()) + (await db.foodLog.count()), 0, 'yash\'s data is gone from the device')
  await db.water.put({ date: '2026-01-06', ml: 500 })
  await syncNow()
  assert.equal(await serverCount('test'), 1, 'test has only its own record')
  assert.equal(await serverCount('yash'), 2, 'yash\'s copy on the server is untouched')
  ok('clearing the device leaves yash\'s server copy alone; test starts empty')

  // 5. yash comes back: his data returns from the server, test's does not appear
  await signOutSafely()
  const y2 = await acc.authenticate('login', base, 'yash', 'longenough1', 'client', false)
  const c2 = await dev.takeover(y2)
  assert.ok(c2 && c2.from === 'test' && c2.hasData)
  await dev.handOver(y2); acc.startSession(y2); await syncNow()
  assert.equal(await db.bodyWeight.count(), 1); assert.equal(await db.foodLog.count(), 1); assert.equal(await db.water.count(), 0)
  ok('yash signs back in: his data returns from the server, test\'s is not mixed in')

  // 6. the same person signing in again is not interrupted
  await signOutSafely()
  await acc.authenticate('login', base, 'yash', 'longenough1', 'client', false)
  assert.equal(await dev.takeover(await acc.authenticate('login', base, 'yash', 'longenough1', 'client', false)), null)
  ok('the same account signing back in is not asked anything')

  // 7. changes that never reached the server are reported to whoever signs in next
  acc.startSession(await acc.authenticate('login', base, 'yash', 'longenough1', 'client', false)); await syncNow()
  await db.bodyWeight.add({ date: '2026-01-09', kg: 79 })
  const cur = acc.getAccount()!
  localStorage.setItem('tracker-account', JSON.stringify({ ...cur, server: 'http://127.0.0.1:1' })) // the server cannot be reached
  await signOutSafely()
  const anu = await acc.authenticate('login', base, 'anu', 'longenough1', 'client', false)
  const c3 = await dev.takeover(anu)
  assert.ok(c3 && c3.unsent >= 1, 'the unsent change is counted: ' + JSON.stringify(c3))
  ok('an unsent change is remembered, so the next person to sign in is warned it would be lost')

  // 8. a device nobody has used with an account (guest data) is claimed by the first account, as before
  store.clear(); db.close(); await db.delete(); await db.open()
  await db.water.put({ date: '2026-02-01', ml: 250 })
  const anu2 = await acc.authenticate('login', base, 'anu', 'longenough1', 'client', false)
  assert.equal(await dev.takeover(anu2), null)
  acc.startSession(anu2); await syncNow()
  assert.equal(await serverCount('anu'), 1)
  ok('data made before any account (guest) goes to the first account that signs in')

  // 9. an old device (from before the owner was written down) is recognised by its sync position
  localStorage.removeItem('tracker-owner')
  localStorage.setItem('tracker-sync', JSON.stringify({ user: 'anu', server: base, cursor: 1, since: 1, last: 1 }))
  assert.equal(acc.deviceOwner()?.user, 'anu')
  ok('a device from before this fix is recognised by its sync position')

  // 12. the state your Mac was really in: the data is yash's, but the owner record says "test" (an older build overwrote it), with no id and no time.
  //     Signing out must not invent a "last synced" time that makes a brand-new 'test' look like the old one.
  store.clear(); db.close(); await db.delete(); await db.open()
  await db.bodyWeight.add({ date: '2026-03-03', kg: 72 })
  store.set('tracker-owner', JSON.stringify({ user: 'test', unsent: 0 }))
  const nt = await acc.authenticate('login', base, 'test', 'longenough1', 'client', false)
  assert.ok(await dev.takeover(nt), 'an owner with no id and no time is never trusted, even after a sign-out in between')
  acc.startSession(nt); await acc.signOut()
  assert.equal(acc.deviceOwner()?.last, undefined, 'signing out does not invent a last-synced time')
  const nt2 = await acc.authenticate('login', base, 'test', 'longenough1', 'client', false)
  assert.ok(await dev.takeover(nt2), 'still asked after the sign-out')
  ok('an owner record the older build got wrong (right name, no id) is not trusted, and signing out does not make it look trusted')

  // 10. the case that got through: an account is deleted and made again under the same name, in the same browser
  store.clear(); db.close(); await db.delete(); await db.open()
  const old = await acc.authenticate('login', base, 'anu', 'longenough1')
  await db.bodyWeight.add({ date: '2026-03-01', kg: 70 }); await syncNow()
  assert.ok((await serverCount('anu')) >= 1)
  await signOutSafely()
  const admin = (await post('/api/login', { username: 'admin', password: 'admin-pass-123' })).body.token
  void admin
  // the server forgets 'anu' and a new 'anu' is registered (a different account that happens to have the same name)
  srv.kill(); await sleep(300)
  const { execFileSync } = await import('node:child_process')
  const env2 = { ...process.env, DB: join(dir, 'a.db') }
  execFileSync('python3', ['server/server.py', 'deluser', 'anu'], { env: env2, stdio: 'ignore' })
  const srv2 = spawn('python3', ['server/server.py', 'serve'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB: join(dir, 'a.db'), ADMIN_PASSWORD: 'admin-pass-123', STATIC: dir }, stdio: 'ignore' })
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/api/health')).ok) break } catch { /* not up yet */ } await sleep(100) }
  await sleep(1100) // so the new account's creation time is later
  assert.equal((await post('/api/register', { username: 'anu', password: 'longenough1' })).status, 201)
  const again = await acc.authenticate('login', base, 'anu', 'longenough1', 'client', false)
  assert.ok(again.createdAt !== old.createdAt || again.id !== old.id, 'the new account is a different account')
  const c = await dev.takeover(again)
  assert.ok(c && c.from === 'anu' && c.hasData, 'same name, different account: the device is not handed over: ' + JSON.stringify(c))
  acc.startSession(again); await syncNow()
  const t4 = (await post('/api/login', { username: 'anu', password: 'longenough1' })).body.token
  assert.equal((await post('/api/sync', { cursor: 0, changes: [] }, t4)).body.changes.filter((x: any) => x.tbl === 'bodyWeight').length, 0, 'nothing from the deleted account reached the new one')
  await dev.handOver(again)
  assert.equal(await db.bodyWeight.count(), 0)
  assert.equal(await dev.takeover(again), null)
  ok('an account deleted and made again under the same name does not inherit the old one\'s data')
  srv2.kill()

  // 11. an old device with no id recorded: recognised by name and last sync time, so a re-made account is still caught
  store.clear(); db.close(); await db.delete(); await db.open()
  await db.bodyWeight.add({ date: '2026-03-02', kg: 71 })
  store.set('tracker-sync', JSON.stringify({ user: 'zed', server: base, cursor: 1, since: 1, last: Date.parse('2026-01-01') }))
  const owner = acc.deviceOwner()!
  assert.equal(acc.ownsDevice(owner, { username: 'zed', createdAt: Math.floor(Date.parse('2026-06-01') / 1000) }), false, 'a "zed" made after the device last synced is not the old zed')
  assert.equal(acc.ownsDevice(owner, { username: 'zed', createdAt: Math.floor(Date.parse('2025-06-01') / 1000) }), true, 'a "zed" older than the last sync is')
  assert.equal(acc.ownsDevice({ user: 'zed', unsent: 0 }, { username: 'zed', createdAt: 1 }), false, 'with nothing to go on, the person is asked')
  ok('a device from before ids were recorded still catches a re-made account')

  console.log('\nALL PASSED')
}
main().then(() => { srv.kill(); process.exit(0) }, (e) => { console.error('\nFAILED', e); srv.kill(); process.exit(1) })
