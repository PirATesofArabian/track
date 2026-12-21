// Run: npx tsx scripts/coach-check.ts  — what a coach sees: rate against the pace band, the calorie advice, thin-data cases.
import assert from 'node:assert/strict'
import { currentOf, macrosFor, suggest, summarize, type ClientRecord } from '../src/lib/coach'
import { shiftDate } from '../src/lib/util'

const T = '2026-03-10'
let n = 0
const rec = (tbl: string, data: object): ClientRecord => ({ uid: `u${n++}`, tbl, data: data as Record<string, unknown>, updatedAt: 1 })
const profile = rec('profile', { id: 1, sex: 'female', heightCm: 160, goal: 'hypertrophy', dailyActivity: 'mixed', experience: 'beginner' })
const settings = rec('settings', { id: 1, kcal: 2150, p: 100, c: 300, f: 60, waterGoal: 3000, stepGoal: 8000 })
/** Daily weights, `perWeek` kg gained per week, starting at `start` kg `days` days ago (a small wobble so it is not a straight line). */
const weights = (start: number, perWeek: number, days: number, every = 1) => {
  const out: ClientRecord[] = []
  for (let i = days; i >= 0; i -= every) out.push(rec('bodyWeight', { date: shiftDate(T, -i), kg: start + (perWeek / 7) * (days - i) + (i % 2 ? 0.1 : -0.1) }))
  return out
}
const food = (days: number, kcal: number) => Array.from({ length: days }, (_, i) => rec('foodLog', { date: shiftDate(T, -i), meal: 'Lunch', name: 'x', qty: 1, serving: '1', kcal, p: 95, c: 250, f: 60 }))
let failed = 0
const test = (name: string, f: () => void) => { try { f(); console.log('  ok  ' + name) } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String((e as Error).message).split('\n').slice(0, 3).join(' | ')) } }

test('no data: waits, invents nothing', () => {
  const s = summarize([], T)
  assert.equal(s.kg, null); assert.equal(s.advice.kind, 'wait'); assert.equal(s.rate, null); assert.equal(s.food.kcal, null)
})
test('2 weigh-ins this week: waits and says why', () => {
  const s = summarize([profile, ...weights(47, 0.2, 40, 20)], T)
  assert.equal(s.advice.kind, 'wait'); assert.match(s.advice.text, /weigh-in/)
})
test('a 47 kg beginner gaining 0.2 kg a week is on track (band 0.12 to 0.24)', () => {
  const s = summarize([profile, settings, ...weights(47, 0.2, 42), ...food(7, 2150)], T)
  assert.equal(s.advice.kind, 'on_track'); assert.equal(s.rate?.basis, 'trend')
  assert.ok(Math.abs(s.band![0] - 0.12) < 0.02 && Math.abs(s.band![1] - 0.24) < 0.03, JSON.stringify(s.band))
})
test('gaining 0.05 kg a week: eat more, by one 150 kcal step', () => {
  const s = summarize([profile, settings, ...weights(47, 0.05, 42), ...food(7, 2150)], T)
  assert.equal(s.advice.kind, 'eat_more'); assert.match(s.advice.text, /150 kcal/)
})
test('gaining 0.6 kg a week: eat less', () => {
  const s = summarize([profile, settings, ...weights(47, 0.6, 42), ...food(7, 2150)], T)
  assert.equal(s.advice.kind, 'eat_less')
})
test('a weight goal needing 0.31 kg a week is shown above the usual pace, and gaining 0.31 is then on track, not too fast', () => {
  const goal = rec('goals', { kind: 'body_weight', startValue: 47, targetValue: 60, targetDate: '2026-11-10', createdAt: '2026-03-01' })
  const s = summarize([profile, settings, goal, ...weights(47, 0.31, 42), ...food(7, 2150)], T)
  assert.equal(s.requiredAboveBand, true); assert.ok(s.required! > 0.28 && s.required! < 0.35, String(s.required))
  assert.equal(s.advice.kind, 'on_track')
})
test('a weight goal inside the usual pace is not flagged', () => {
  const goal = rec('goals', { kind: 'body_weight', startValue: 47, targetValue: 52, targetDate: '2026-11-10', createdAt: '2026-03-01' })
  assert.equal(summarize([profile, goal, ...weights(47, 0.2, 42)], T).requiredAboveBand, false)
})
test('thin food logging is called out', () => {
  const s = summarize([profile, settings, ...weights(47, 0.2, 42), ...food(2, 2150)], T)
  assert.match(s.advice.text, /only 2 of the last 7 days/)
})
test('under 3 weeks of data uses this week against last week', () => {
  const s = summarize([profile, ...weights(47, 0.2, 13)], T)
  assert.equal(s.rate?.basis, 'weeks'); assert.ok(Math.abs(s.rate!.kgPerWeek - 0.2) < 0.08, String(s.rate!.kgPerWeek))
})
test('training and steps are counted over their windows', () => {
  const w = (d: string) => rec('workouts', { date: d, name: 'FB', startedAt: 1, finishedAt: 2, exercises: [] })
  const st = (d: string, steps: number) => rec('activity', { date: d, kind: 'steps', steps, kcal: 0, kcalSource: 'estimated' })
  const s = summarize([profile, settings, w(shiftDate(T, -1)), w(shiftDate(T, -3)), w(shiftDate(T, -20)), st(T, 8000), st(shiftDate(T, -1), 6000)], T)
  assert.equal(s.training.sessions14, 2); assert.equal(s.training.last, shiftDate(T, -1)); assert.equal(s.steps.avg, 7000)
})
test('suggest: the client\'s numbers under a chosen goal, for the coach to start from', () => {
  const p2 = rec('profile', { id: 1, sex: 'female', heightCm: 160, birthDate: '2002-05-01', goal: 'general_fitness', dailyActivity: 'sitting', experience: 'beginner', trainingDays: 3, sessionMinutes: 60 })
  const recs = [p2, ...weights(47, 0.2, 42)]
  const a = suggest(recs, 'hypertrophy', T)!, b = suggest(recs, 'fat_loss', T)!
  assert.ok(a && b); assert.ok(a.kcal > b.kcal, 'a muscle-gain target is above a fat-loss one')
  assert.ok(a.p >= 80 && a.p <= 110, String(a.p)); assert.ok(a.paceKgPerWeek > 0 && b.paceKgPerWeek < 0)
  assert.equal(suggest([profile], 'hypertrophy', T), null, 'no weight, no suggestion')
  assert.equal(suggest([], 'hypertrophy', T), null)
  const m = macrosFor(2150, 47, 100); assert.ok(Math.abs(m.p * 4 + m.c * 4 + m.f * 9 - 2150) <= 60)
})
test('currentOf reads what is set now', () => {
  const g = { uid: 'goal:coach-weight', tbl: 'goals', data: { kind: 'body_weight', targetValue: 60, targetDate: '2026-08-31', createdAt: T }, updatedAt: 1 }
  const c = currentOf([settings, profile, g])
  assert.equal(c.settings?.kcal, 2150); assert.equal(c.goal, 'hypertrophy'); assert.equal(c.goalKg, 60); assert.equal(c.goalDate, '2026-08-31')
  assert.equal(currentOf([]).goalKg, null)
})
if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nALL PASSED')
