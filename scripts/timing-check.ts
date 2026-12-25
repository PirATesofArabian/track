// Run: npx tsx scripts/timing-check.ts — training time from history, and which meals get the carbs.
import assert from 'node:assert/strict'
import { timingPlan, usualTraining } from '../src/lib/timing'
import type { Workout } from '../src/lib/db'

const today = '2026-03-20'
const at = (n: number, h: number, m = 0, mins = 60, extra: Partial<Workout> = {}): Workout => {
  const d = new Date(`${today}T00:00:00`); d.setDate(d.getDate() - n); d.setHours(h, m, 0, 0)
  return { date: d.toISOString().slice(0, 10), name: 'x', startedAt: d.getTime(), finishedAt: d.getTime() + mins * 60000, exercises: [], ...extra }
}
// 5 timed sessions around 6:30 pm
const ws = [1, 3, 5, 7, 9].map((n, i) => at(n, 18, 30 + (i % 2) * 15))
const u = usualTraining(ws, today)!
assert.ok(u && u.sessions === 5 && u.start >= 18.5 && u.start <= 18.75 && u.minutes === 60, 'usual time from timed sessions: ' + JSON.stringify(u))
assert.equal(usualTraining(ws.slice(0, 2), today), null, 'needs three sessions')
// sessions typed in afterwards (made-up 18:00, minutes set) and unfinished ones are not counted
const fake = [1, 2, 3, 4, 5].map((n) => at(n, 18, 0, 60, { minutes: 60 }))
assert.equal(usualTraining(fake, today), null, 'typed-in sessions do not count')
assert.equal(usualTraining([1, 2, 3, 4].map((n) => at(n, 18, 0)), today), null, 'an exact 18:00 start is the made-up one')
assert.equal(usualTraining([1, 2, 3].map((n) => ({ ...at(n, 7), finishedAt: undefined })), today), null, 'unfinished sessions do not count')
assert.equal(usualTraining(ws.map((w) => ({ ...w, startedAt: w.startedAt - 40 * 86400000 })), today), null, 'only the last 28 days')

// 6:30 pm session: snacks (5 pm) before, dinner (8:30 pm) after; 200 g carbs a day moved, never added
const p = timingPlan({ start: 18.5, minutes: 60, dayCarbs: 200 })
assert.deepEqual([p.pre, p.post, p.preCarbs, p.postCarbs], ['snacks', 'dinner', 60, 60])
assert.equal(p.preCarbs! + p.postCarbs! + p.otherCarbs * p.others.length, 200, 'the day total is unchanged')
// 6 am session: nothing sits 45 minutes to 3.5 h before, breakfast (8:00) is after
const q = timingPlan({ start: 6, minutes: 60, dayCarbs: 200 })
assert.deepEqual([q.pre, q.post], [null, 'breakfast'])
// midday session: lunch is 'about two hours before' only if it fits, here 3 pm start: lunch 13:00 is 2 h before; dinner is 4.5 h after the end so no post meal, snacks 17:00 is 1 h after the end
const r = timingPlan({ start: 15, minutes: 60, dayCarbs: 300 })
assert.deepEqual([r.pre, r.post, r.preCarbs, r.postCarbs], ['lunch', 'snacks', 90, 90])
// already trained: only the meal after
const s = timingPlan({ start: 15, minutes: 60, dayCarbs: 300, postOnly: true })
assert.deepEqual([s.pre, s.post], [null, 'snacks'])
assert.equal(r.preCarbs! + r.postCarbs! + r.otherCarbs * r.others.length, 300, 'midday plan keeps the total too')
console.log('ALL PASSED')
