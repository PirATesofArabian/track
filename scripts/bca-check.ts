// Run: npx tsx scripts/bca-check.ts  — birth date rules and body-composition report fields.
import assert from 'node:assert/strict'
import { birthDateError } from '../src/lib/body'
import { bcaErrors, bcaLine, bcaMeasurement, latestBca } from '../src/lib/bca'
import { bcaOf } from '../src/lib/coach'

const T = '2026-12-20'
let failed = 0
const test = (n: string, f: () => void) => { try { f(); console.log('  ok  ' + n) } catch (e) { failed++; console.log('  FAIL ' + n + '\n       ' + String((e as Error).message).split('\n').slice(0, 3).join(' | ')) } }

test('birth date: a normal one passes, empty passes (it is optional)', () => {
  assert.equal(birthDateError('2002-05-01', T), null); assert.equal(birthDateError('1980-02-29', T), null); assert.equal(birthDateError(undefined, T), null); assert.equal(birthDateError('', T), null)
})
test('birth date: 9999 and other years in the future are refused', () => {
  assert.match(birthDateError('9999-01-01', T)!, /future/); assert.match(birthDateError('2027-01-01', T)!, /future/); assert.match(birthDateError('2026-12-21', T)!, /future/)
})
test('birth date: five-digit years and half-typed dates are refused', () => {
  assert.ok(birthDateError('99999-01-01', T)); assert.ok(birthDateError('2002-5-1', T)); assert.ok(birthDateError('abc', T))
})
test('birth date: dates that do not exist are refused', () => {
  assert.match(birthDateError('2001-02-29', T)!, /does not exist/); assert.match(birthDateError('2002-13-01', T)!, /does not exist/); assert.match(birthDateError('2002-04-31', T)!, /does not exist/)
})
test('birth date: over 100 and under 10 are refused, with the edges allowed', () => {
  assert.match(birthDateError('1900-01-01', T)!, /over 100/); assert.match(birthDateError('1850-01-01', T)!, /year/); assert.match(birthDateError('2020-01-01', T)!, /10 and up/)
  assert.equal(birthDateError('1926-12-20', T), null) // exactly 100
  assert.equal(birthDateError('2016-12-20', T), null) // exactly 10
  assert.equal(birthDateError('1926-12-19', T), null) // 100 years and a day is still age 100
  assert.match(birthDateError('1925-12-20', T)!, /over 100/) // age 101
  assert.match(birthDateError('2016-12-21', T)!, /10 and up/)
})

test('report: a typical report passes', () => {
  assert.deepEqual(bcaErrors({ bodyFatPct: 24.5, skeletalMuscleKg: 19.2, weightKg: 47, visceralFat: 2, bmr: 1180, metabolicAge: 21 }, '2026-12-01', T), {})
})
test('report: an empty report, or a date alone, is refused', () => {
  assert.ok(bcaErrors({}, '2026-12-01', T)._); assert.ok(bcaErrors({ device: 'InBody' }, '2026-12-01', T)._)
})
test('report: slipped decimals and wrong units are caught per field', () => {
  const e = bcaErrors({ bodyFatPct: 245, skeletalMuscleKg: 1.9, weightKg: 4.7, bmr: 118, visceralFat: 200, bodyWaterPct: 5.5 }, '2026-12-01', T)
  for (const k of ['bodyFatPct', 'skeletalMuscleKg', 'weightKg', 'bmr', 'visceralFat', 'bodyWaterPct']) assert.ok(e[k], k)
  assert.match(e.bodyFatPct, /3 to 60/)
})
test('report: whole-number fields refuse decimals; NaN and negatives are refused', () => {
  assert.ok(bcaErrors({ bmr: 1180.5 }, '2026-12-01', T).bmr); assert.ok(bcaErrors({ metabolicAge: 21.5 }, '2026-12-01', T).metabolicAge)
  assert.ok(bcaErrors({ bodyFatPct: NaN }, '2026-12-01', T).bodyFatPct); assert.ok(bcaErrors({ bodyFatPct: -5 }, '2026-12-01', T).bodyFatPct)
})
test('report: the date must be real, not in the future, not before 2000', () => {
  assert.ok(bcaErrors({ bodyFatPct: 24 }, '2026-12-21', T).date); assert.ok(bcaErrors({ bodyFatPct: 24 }, '9999-01-01', T).date)
  assert.ok(bcaErrors({ bodyFatPct: 24 }, '1999-12-31', T).date); assert.ok(bcaErrors({ bodyFatPct: 24 }, '', T).date)
  assert.equal(bcaErrors({ bodyFatPct: 24 }, T, T).date, undefined)
})
test('report: stored with body fat copied to bodyFatPct, empty fields left out', () => {
  const m = bcaMeasurement('2026-12-01', { bodyFatPct: 24.5, skeletalMuscleKg: 19.2, device: '  InBody  ' })
  assert.equal(m.bodyFatPct, 24.5); assert.deepEqual(m.bca, { bodyFatPct: 24.5, skeletalMuscleKg: 19.2, device: 'InBody' })
  const n = bcaMeasurement('2026-12-01', { skeletalMuscleKg: 19.2 })
  assert.equal(n.bodyFatPct, null); assert.equal(n.bca!.bodyFatPct, undefined)
  const keep = bcaMeasurement('2026-12-02', { bodyFatPct: 23 }, { id: 7, date: '2026-12-01', note: 'x', bca: { bodyFatPct: 24 } })
  assert.equal(keep.id, 7); assert.equal(keep.bodyFatPct, 23); assert.equal(keep.note, 'x')
})
test('report: the newest one is found, and a plain tape row is not a report', () => {
  const ms = [{ id: 1, date: '2026-11-01', waistCm: 70 }, { id: 2, date: '2026-11-10', bca: { bodyFatPct: 25 } }, { id: 3, date: '2026-12-01', bca: { bodyFatPct: 24 } }, { id: 4, date: '2026-12-10', waistCm: 69 }]
  assert.equal(latestBca(ms)!.id, 3); assert.equal(latestBca([ms[0], ms[3]]), null)
  assert.match(bcaLine({ bodyFatPct: 24, skeletalMuscleKg: 19.2, visceralFat: 2 }), /Body fat 24% · Skeletal muscle mass 19.2 kg · Visceral fat level 2/)
})
test('coach: sees the newest report from the shared records', () => {
  const rec = (uid: string, data: object) => ({ uid, tbl: 'measurements', data: data as Record<string, unknown>, updatedAt: 1 })
  const r = bcaOf([rec('a', { date: '2026-11-10', bca: { bodyFatPct: 25 } }), rec('b', { date: '2026-12-01', bca: { bodyFatPct: 24 } })])
  assert.equal(r?.date, '2026-12-01'); assert.equal(r?.bca.bodyFatPct, 24); assert.equal(bcaOf([]), null)
})
if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nALL PASSED')
