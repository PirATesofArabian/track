// Run: npx tsx scripts/intake-check.ts  — the "About me" form: what is refused, what is saved, what a coach sees.
import assert from 'node:assert/strict'
import { DEFAULT_PROFILE, type Profile } from '../src/lib/db'
import { applyIntake, formOf, intakeErrors, intakeLines, type IntakeForm } from '../src/lib/intake'

const T = '2026-12-20'
let failed = 0
const test = (n: string, f: () => void) => { try { f(); console.log('  ok  ' + n) } catch (e) { failed++; console.log('  FAIL ' + n + '\n       ' + String((e as Error).message).split('\n').slice(0, 3).join(' | ')) } }
const good: IntakeForm = { sex: 'female', heightCm: 160, birthDate: '2002-05-01', weightKg: 47, experience: 'beginner', trainingDays: 3, eating: 'nonveg', lunch: 'order', access: 'gym', injuries: '', health: '', avoid: '', wants: '' }
const err = (o: Partial<IntakeForm>, has = false) => intakeErrors({ ...good, ...o }, T, has)

test('a complete form has no errors', () => assert.deepEqual(err({}), {}))
test('an empty form asks for every required field, texts are optional', () => {
  const e = intakeErrors(formOf(undefined), T, false)
  for (const k of ['sex', 'heightCm', 'birthDate', 'weightKg', 'experience', 'trainingDays', 'eating', 'lunch', 'access']) assert.ok(e[k], k)
  for (const k of ['injuries', 'health', 'avoid', 'wants']) assert.equal(e[k], undefined, k)
})
test('height: 99 and 251 refused, 100 and 250 allowed, 1700 and 0 refused', () => {
  assert.ok(err({ heightCm: 99 }).heightCm); assert.ok(err({ heightCm: 251 }).heightCm); assert.ok(err({ heightCm: 1700 }).heightCm); assert.ok(err({ heightCm: 0 }).heightCm)
  assert.equal(err({ heightCm: 100 }).heightCm, undefined); assert.equal(err({ heightCm: 250 }).heightCm, undefined)
})
test('height: NaN and Infinity are refused', () => { assert.ok(err({ heightCm: NaN }).heightCm); assert.ok(err({ heightCm: Infinity }).heightCm) })
test('weight: 19.9 and 300.1 refused, 20 and 300 allowed, negative refused', () => {
  assert.ok(err({ weightKg: 19.9 }).weightKg); assert.ok(err({ weightKg: 300.1 }).weightKg); assert.ok(err({ weightKg: -5 }).weightKg)
  assert.equal(err({ weightKg: 20 }).weightKg, undefined); assert.equal(err({ weightKg: 300 }).weightKg, undefined)
})
test('weight is required only when there is no weigh-in yet', () => {
  assert.ok(err({ weightKg: null }, false).weightKg); assert.equal(err({ weightKg: null }, true).weightKg, undefined)
  assert.ok(err({ weightKg: 5 }, true).weightKg, 'a typed weight is checked even when one exists')
})
test('birth date uses the same rules as the profile', () => {
  assert.ok(err({ birthDate: '' }).birthDate); assert.match(err({ birthDate: '9999-01-01' }).birthDate, /future/); assert.match(err({ birthDate: '2001-02-29' }).birthDate, /does not exist/)
  assert.match(err({ birthDate: '2020-01-01' }).birthDate, /10 and up/); assert.ok(err({ birthDate: '2002-5-1' }).birthDate)
})
test('training days: whole number 1 to 7', () => {
  for (const d of [0, 8, 2.5, -1, NaN]) assert.ok(err({ trainingDays: d }).trainingDays, String(d))
  for (const d of [1, 7]) assert.equal(err({ trainingDays: d }).trainingDays, undefined)
})
test('text: 300 characters pass, 301 refused, spaces around do not count, control characters refused', () => {
  assert.equal(err({ wants: 'a'.repeat(300) }).wants, undefined); assert.ok(err({ wants: 'a'.repeat(301) }).wants)
  assert.equal(err({ wants: '  ' + 'a'.repeat(300) + '  ' }).wants, undefined)
  assert.ok(err({ injuries: 'knee\u0000' }).injuries); assert.equal(err({ injuries: 'knee\nleft' }).injuries, undefined)
})
test('saving keeps the rest of the profile, including the goal the coach set', () => {
  const cur: Profile = { ...DEFAULT_PROFILE, goal: 'hypertrophy', goalChosen: true, dailyActivity: 'sitting' }
  const p = applyIntake(cur, { ...good, wants: '  gain 13 kg  ', avoid: '' }, T)
  assert.equal(p.goal, 'hypertrophy'); assert.equal(p.goalChosen, true); assert.equal(p.dailyActivity, 'sitting')
  assert.equal(p.heightCm, 160); assert.equal(p.sex, 'female'); assert.equal(p.trainingDays, 3); assert.equal(p.experience, 'beginner')
  assert.deepEqual(p.intake, { eating: 'nonveg', lunch: 'order', access: 'gym', wants: 'gain 13 kg', at: T })
})
test('the form reads back what was saved, and starts empty for a profile that never filled it in', () => {
  const p = applyIntake(DEFAULT_PROFILE, { ...good, health: 'asthma', injuries: 'left knee' }, T)
  const f = formOf(p)
  assert.equal(f.sex, 'female'); assert.equal(f.heightCm, 160); assert.equal(f.birthDate, '2002-05-01'); assert.equal(f.weightKg, null)
  assert.equal(f.health, 'asthma'); assert.equal(f.injuries, 'left knee'); assert.equal(f.eating, 'nonveg')
  const blank = formOf(DEFAULT_PROFILE)
  assert.equal(blank.sex, null, 'the default "male" is not an answer'); assert.equal(blank.experience, null); assert.equal(blank.trainingDays, null)
})
test('the coach sees nothing until it is filled in, then every line, with "none given" for blanks', () => {
  assert.deepEqual(intakeLines(DEFAULT_PROFILE), []); assert.deepEqual(intakeLines(undefined), [])
  const l = Object.fromEntries(intakeLines(applyIntake(DEFAULT_PROFILE, { ...good, health: 'asthma' }, T)))
  assert.equal(l.Eats, 'Non-veg'); assert.equal(l.Lunch, 'Order or buy'); assert.equal(l.Trains, 'Gym'); assert.equal(l.Lifting, 'beginner · 3 days a week')
  assert.equal(l['Health and medicines'], 'asthma'); assert.equal(l.Injuries, 'none given')
})
if (failed) { console.log(`\n${failed} failed`); process.exit(1) } else console.log('\nall passed')
