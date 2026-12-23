// Run: npx tsx scripts/targetplan-check.ts — "Plan to my target date": calories from a target weight and date, kept inside safe limits.
import assert from 'node:assert/strict'
import { planToTarget } from '../src/lib/targetplan'
import { kcalFloor } from '../src/lib/adaptive'

let failed = 0
const test = (n: string, f: () => void) => { try { f(); console.log('  ok  ' + n) } catch (e) { failed++; console.log('  FAIL ' + n + '\n       ' + String((e as Error).message).split('\n').slice(0, 3).join(' | ')) } }
const T = '2026-01-01', TDEE = 2500, BMR = 1700
const base = { kg: 80, today: T, tdee: TDEE, bmr: BMR, heightCm: 175 }
const on = (d: number) => new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10)

test('already at the target (within 0.5 kg): nothing to plan', () => assert.equal(planToTarget({ ...base, targetKg: 79.7, targetDate: on(60) }).status, 'hold'))
test('a target but no date: asks for a date', () => assert.equal(planToTarget({ ...base, targetKg: 72, targetDate: null }).status, 'no_date'))
test('a date that has passed: refused', () => assert.equal(planToTarget({ ...base, targetKg: 72, targetDate: on(0) }).status, 'date_passed'))
test('lose 4 kg in 10 weeks = 0.4 kg/week, which is 440 kcal a day under: 2500 - 440 = 2060, rounded to 2050', () => {
  const p = planToTarget({ ...base, targetKg: 76, targetDate: on(70) })
  assert.ok(p.status === 'on_time'); if (p.status !== 'on_time') return
  assert.equal(p.direction, 'lose'); assert.equal(p.kcal, 2050); assert.equal(p.limitedBy, null); assert.equal(p.earliestDate, null)
  assert.ok(Math.abs(p.requiredPace - -0.4) < 1e-9)
  assert.ok(p.perDay < 0 && Math.abs(p.pace - -0.4) < 0.02, 'real pace stays close to the pace needed')
})
test('lose 10 kg in 4 weeks needs 2.5 kg/week: too fast. 1% of 80 kg = 0.8 kg/week would be 1600 kcal, but that is under the floor (BMR 1700), so the floor holds', () => {
  const p = planToTarget({ ...base, targetKg: 70, targetDate: on(28) })
  assert.ok(p.status === 'too_fast'); if (p.status !== 'too_fast') return
  assert.equal(p.kcal, 1700); assert.equal(p.limitedBy, 'floor'); assert.ok(Math.abs(p.requiredPace - -2.5) < 1e-9)
})
test('pace cap alone (floor not reached): 1% of 80 kg = 0.8 kg/week = 880 kcal under, 2500 - 880 = 1620, rounded to 1600, with a low BMR', () => {
  const p = planToTarget({ ...base, bmr: 1400, targetKg: 70, targetDate: on(28) })
  assert.ok(p.status === 'too_fast'); if (p.status !== 'too_fast') return
  assert.equal(p.kcal, 1600); assert.equal(p.limitedBy, 'pace')
})
test('floor: a small, light person is never put under the calorie floor', () => {
  const p = planToTarget({ kg: 62, targetKg: 56, targetDate: on(21), today: T, tdee: 1700, bmr: 1250, heightCm: 170 }) // BMI 19.4 at the target; 1% of 62 kg would be about 1020 kcal
  assert.ok(p.status === 'too_fast'); if (p.status !== 'too_fast') return
  assert.ok(p.kcal >= kcalFloor(1250), `kcal ${p.kcal} >= floor ${kcalFloor(1250)}`)
  assert.equal(p.limitedBy, 'floor')
})
test('too fast: the earliest safe date is given, and is later than the date asked for', () => {
  const p = planToTarget({ ...base, targetKg: 70, targetDate: on(28) })
  assert.ok(p.status === 'too_fast'); if (p.status !== 'too_fast') return
  assert.ok(p.earliestDate && p.earliestDate > on(28), `earliest ${p.earliestDate}`)
  const weeksNeeded = 10 / Math.abs(p.pace)
  assert.equal(p.earliestDate, on(Math.ceil(weeksNeeded * 7)))
})
test('target under BMI 18.5 is refused: 175 cm, 55 kg = 18.0', () => {
  const p = planToTarget({ ...base, targetKg: 55, targetDate: on(300) })
  assert.equal(p.status, 'target_too_low')
})
test('BMI check is for losing only: gaining toward a low number is not refused', () => assert.notEqual(planToTarget({ ...base, kg: 50, targetKg: 56, targetDate: on(200) }).status, 'target_too_low'))
test('gain 2 kg in 20 weeks = 0.1 kg/week = 110 kcal a day over: 2610, rounded to 2600', () => {
  const p = planToTarget({ ...base, targetKg: 82, targetDate: on(140) })
  assert.ok(p.status === 'on_time'); if (p.status !== 'on_time') return
  assert.equal(p.direction, 'gain'); assert.equal(p.kcal, 2600); assert.ok(p.perDay > 0)
})
test('gain 6 kg in 4 weeks is too fast: held at 0.5% of 80 kg = 0.4 kg/week', () => {
  const p = planToTarget({ ...base, targetKg: 86, targetDate: on(28) })
  assert.ok(p.status === 'too_fast'); if (p.status !== 'too_fast') return
  assert.equal(p.limitedBy, 'pace'); assert.ok(p.pace > 0 && p.pace <= 0.4 + 0.02); assert.ok(p.earliestDate && p.earliestDate > on(28))
})
test('the plan never points the wrong way: losing never gives calories above maintenance, gaining never below', () => {
  for (const [t, d] of [[76, 70], [70, 28], [60, 200], [85, 40], [90, 365]] as const) {
    const p = planToTarget({ ...base, targetKg: t, targetDate: on(d) })
    if (p.status === 'on_time' || p.status === 'too_fast') assert.ok(p.direction === 'lose' ? p.kcal <= TDEE : p.kcal >= TDEE, `${t}/${d}: ${p.kcal}`)
  }
})
test('kcal is a multiple of 50', () => { const p = planToTarget({ ...base, targetKg: 77.3, targetDate: on(90) }); assert.ok(p.status === 'on_time' && p.kcal % 50 === 0) })

console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
