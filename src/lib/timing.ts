import type { Workout } from './db'
import type { Meal } from './mealplan'

// Training time and meals: which meals sit before and after a session, and how many of the day's carbs to put there.
// My own rule of thumb, not from a paper. The day's carbs are moved, never added, so a cut stays a cut.

const MEALS: Meal[] = ['breakfast', 'lunch', 'snacks', 'dinner']
/** The clock time each meal is treated as (the same times the day plan shows). */
export const MEAL_AT: Record<Meal, number> = { breakfast: 8, lunch: 13, snacks: 17, dinner: 20.5 }
const PRE_GAP = { min: 0.75, best: 2, max: 3.5 } // hours between the meal and the start of the session
const POST_MAX = 3 // hours between the end of the session and the meal
export const PRE_SHARE = 0.3, POST_SHARE = 0.3 // share of the day's carbs

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const atEvening = (t: number) => { const d = new Date(t); return d.getHours() === 18 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0 }

/** When you usually start, and for how long, from your last 28 days of timed sessions (needs 3). Sessions typed in afterwards are skipped: they carry a made-up 18:00 start. */
export function usualTraining(workouts: Workout[], today: string): { start: number; minutes: number; sessions: number } | null {
  const from = new Date(`${today}T00:00:00`).getTime() - 28 * 86400000
  const real = workouts.filter((w) => w.finishedAt && w.startedAt >= from && w.minutes === undefined && !atEvening(w.startedAt))
  if (real.length < 3) return null
  const start = median(real.map((w) => { const d = new Date(w.startedAt); return d.getHours() + d.getMinutes() / 60 }))
  const minutes = Math.min(150, Math.max(20, median(real.map((w) => (w.finishedAt! - w.startedAt) / 60000))))
  return { start: Math.round(start * 4) / 4, minutes: Math.round(minutes), sessions: real.length }
}

export type TimingPlan = { pre: Meal | null; post: Meal | null; preCarbs: number | null; postCarbs: number | null; otherCarbs: number; others: Meal[] }

const fiveG = (x: number) => Math.round(x / 5) * 5

/** The meal about two hours before the session (at least 45 minutes, at most 3.5 hours), the first meal within 3 hours after it, and the carbs for them out of the day's. */
export function timingPlan(o: { start: number; minutes: number; dayCarbs: number; postOnly?: boolean }): TimingPlan {
  const end = o.start + o.minutes / 60
  let pre: Meal | null = null
  if (!o.postOnly) {
    const c = MEALS.filter((m) => { const g = o.start - MEAL_AT[m]; return g >= PRE_GAP.min && g <= PRE_GAP.max })
    pre = c.sort((a, b) => Math.abs(o.start - MEAL_AT[a] - PRE_GAP.best) - Math.abs(o.start - MEAL_AT[b] - PRE_GAP.best))[0] ?? null
  }
  const post = MEALS.filter((m) => { const g = MEAL_AT[m] - end; return g >= 0 && g <= POST_MAX && m !== pre }).sort((a, b) => MEAL_AT[a] - MEAL_AT[b])[0] ?? null
  const preCarbs = pre ? fiveG(o.dayCarbs * PRE_SHARE) : null, postCarbs = post ? fiveG(o.dayCarbs * POST_SHARE) : null
  const others = MEALS.filter((m) => m !== pre && m !== post)
  const rest = o.dayCarbs - (preCarbs ?? 0) - (postCarbs ?? 0)
  return { pre, post, preCarbs, postCarbs, otherCarbs: others.length ? fiveG(rest / others.length) : 0, others }
}
