// Run: npx tsx scripts/targets-check.ts  — a change of target counts from the day it is made; earlier days keep theirs.
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { historyAfter, targetsOn } from '../src/lib/targets'
import { todayStr, shiftDate } from '../src/lib/util'

const store = new Map<string, string>()
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } })
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'test', onLine: true }, configurable: true })
let failed = 0
const test = async (n: string, f: () => void | Promise<void>) => { try { await f(); console.log('  ok  ' + n) } catch (e) { failed++; console.log('  FAIL ' + n + '\n       ' + String((e as Error).message).split('\n').slice(0, 4).join(' | ')) } }

async function main() {
  const { db } = await import('../src/lib/db')
  const T = todayStr(), Y = shiftDate(T, -1), LONG_AGO = shiftDate(T, -60)
  const base = { id: 1 as const, kcal: 2100, p: 170, c: 220, f: 60, waterGoal: 3000, stepGoal: 8000 }

  await test('pure: no change in targets stores nothing', () => assert.equal(historyAfter(base, { ...base, seededPlan: true }, T), null))
  await test('pure: a change keeps the old numbers for earlier days and the new ones from today', () => {
    const h = historyAfter(base, { ...base, kcal: 2000 }, T)!
    assert.equal(h.length, 2); assert.equal(h[1].from, T); assert.equal(h[1].kcal, 2000)
    const s = { ...base, kcal: 2000, history: h }
    assert.equal(targetsOn(s, Y).kcal, 2100); assert.equal(targetsOn(s, LONG_AGO).kcal, 2100)
    assert.equal(targetsOn(s, T).kcal, 2000); assert.equal(targetsOn(s, shiftDate(T, 1)).kcal, 2000)
  })
  await test('pure: no history means today\'s numbers for every day', () => assert.equal(targetsOn(base, LONG_AGO).kcal, 2100))
  await test('pure: two changes on different days give three periods', () => {
    const h1 = historyAfter(base, { ...base, kcal: 2000 }, shiftDate(T, -10))!
    const s1 = { ...base, kcal: 2000, history: h1 }
    const h2 = historyAfter(s1, { ...s1, kcal: 1900, stepGoal: 10000 }, T)!
    const s = { ...s1, kcal: 1900, stepGoal: 10000, history: h2 }
    assert.deepEqual([targetsOn(s, shiftDate(T, -20)).kcal, targetsOn(s, shiftDate(T, -5)).kcal, targetsOn(s, T).kcal], [2100, 2000, 1900])
    assert.deepEqual([targetsOn(s, shiftDate(T, -5)).stepGoal, targetsOn(s, T).stepGoal], [8000, 10000])
  })
  await test('pure: changing again the same day replaces that day\'s step and keeps the older one', () => {
    const s1 = { ...base, kcal: 2000, history: historyAfter(base, { ...base, kcal: 2000 }, T)! }
    const h = historyAfter(s1, { ...s1, kcal: 1950 }, T)!
    assert.equal(h.length, 2); assert.equal(targetsOn({ ...s1, kcal: 1950, history: h }, Y).kcal, 2100)
  })

  await db.settings.put(base as any)
  await test('db: a put that changes a target records it from today', async () => {
    await db.settings.put({ ...base, kcal: 2000, f: 55 } as any)
    const s = (await db.settings.get(1))!
    assert.equal(s.kcal, 2000); assert.equal(s.history!.length, 2)
    assert.equal(targetsOn(s, Y).kcal, 2100); assert.equal(targetsOn(s, Y).f, 60); assert.equal(targetsOn(s, T).f, 55)
  })
  await test('db: a put that changes nothing about targets adds no step', async () => {
    const s = (await db.settings.get(1))!
    await db.settings.put({ ...s, seededPlan: true })
    assert.equal((await db.settings.get(1))!.history!.length, 2)
  })
  await test('db: Undo (putting the earlier row back, with its own history) restores exactly that', async () => {
    const before = (await db.settings.get(1))!
    await db.settings.put({ ...before, kcal: 1800 })
    assert.equal((await db.settings.get(1))!.kcal, 1800)
    await db.settings.put(before)
    const s = (await db.settings.get(1))!
    assert.equal(s.kcal, 2000); assert.deepEqual(s.history, before.history)
  })
  await test('db: Undo of the very first change (a row that had no history) leaves today\'s numbers right and earlier days unchanged', async () => {
    await db.settings.clear()
    await db.settings.put(base as any)
    const before = (await db.settings.get(1))!
    await db.settings.put({ ...before, stepGoal: 12000 })
    await db.settings.put(before)
    const s = (await db.settings.get(1))!
    assert.equal(targetsOn(s, T).stepGoal, 8000); assert.equal(targetsOn(s, Y).stepGoal, 8000)
  })
  await test('db: the way the app saves (spread the current row, with its history, and change one number) records a step and stamps the edit time', async () => {
    await db.settings.clear()
    await db.settings.put(base as any)
    await db.settings.put({ ...(await db.settings.get(1))!, kcal: 2000 })
    const cur = (await db.settings.get(1))!
    const t0 = (cur as any).updatedAt
    await new Promise((r) => setTimeout(r, 5))
    await db.settings.put({ ...cur, kcal: 1900, stepGoal: 10000 })
    const s = (await db.settings.get(1))! as any
    assert.equal(s.history.length, 2); assert.equal(s.history[1].kcal, 1900) // the same day: one step, replaced
    assert.equal(targetsOn(s, Y).kcal, 2100); assert.equal(targetsOn(s, Y).stepGoal, 8000)
    assert.ok(s.updatedAt > t0, 'edit time moved, so it syncs'); assert.ok(s.uid)
  })
  if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
  console.log('\nALL PASSED')
}
void main()
