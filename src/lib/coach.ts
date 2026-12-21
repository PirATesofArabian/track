// What a coach sees about a client who has shared their data (read-only). Pure functions over the records the server sends
// (GET /api/coach/data), so the same rules can be checked without a browser: scripts/coach-check.ts.
import { DEFAULT_PROFILE, type ActivityLog, type BodyWeight, type FoodEntry, type Goal, type GoalRec, type Measurement, type Profile, type Routine, type Settings, type Workout } from './db'
import { bodySnapshot, paceKgPerWeek, splitMacros, targetRate, weightRate, weightTrend } from './body'
import { latestBca } from './bca'
import { daySteps } from './burn'
import { MIN_LOGGED_KCAL, dayTotals } from './foodinsights'
import { daysBetween, shiftDate } from './util'

export type ClientRecord = { uid: string; tbl: string; data: Record<string, unknown>; updatedAt: number }

/** One step of the calorie change, then wait. Small steps keep the weight trend readable. */
export const KCAL_STEP = 150
const TOL = 0.0005 // of body weight per week, same slack as body.ts rateVerdict

export type Advice = { kind: 'wait' | 'on_track' | 'eat_more' | 'eat_less'; text: string }
export type ClientSummary = {
  kg: number | null
  weighIns7: number
  lastWeighIn: string | null
  rate: { kgPerWeek: number; basis: 'trend' | 'weeks' } | null
  band: [number, number] | null // kg per week, low to high
  required: number | null // kg per week needed to reach the weight goal by its date
  requiredAboveBand: boolean
  food: { loggedDays: number; kcal: number | null; p: number | null; kcalTarget: number | null; pTarget: number | null }
  training: { sessions14: number; last: string | null }
  steps: { avg: number | null; target: number | null }
  goal: Profile['goal'] | null
  advice: Advice
}

const rows = <T>(recs: ClientRecord[], tbl: string) => recs.filter((r) => r.tbl === tbl).map((r) => r.data as unknown as T)
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
const r1 = (n: number) => Math.round(n * 10) / 10

/** Mean of the weights logged in [from, to], or null when there are fewer than `min`. */
const meanBetween = (ws: BodyWeight[], from: string, to: string, min: number) => {
  const v = ws.filter((w) => w.date >= from && w.date <= to).map((w) => w.kg)
  return v.length >= min ? avg(v) : null
}

export function summarize(recs: ClientRecord[], today: string): ClientSummary {
  const weights = rows<BodyWeight>(recs, 'bodyWeight')
  const food = rows<FoodEntry>(recs, 'foodLog')
  const workouts = rows<Workout>(recs, 'workouts')
  const activity = rows<ActivityLog>(recs, 'activity')
  const goals = rows<GoalRec>(recs, 'goals')
  const profile = rows<Profile>(recs, 'profile')[0] ?? null
  const settings = rows<Settings>(recs, 'settings')[0] ?? null

  const trend = weightTrend(weights)
  const kg = trend.length ? trend[trend.length - 1].trendKg : null
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date))
  const weighIns7 = weights.filter((w) => w.date > shiftDate(today, -7) && w.date <= today).length

  // Rate: the app's own 4-week slope when it has enough weigh-ins, else this week's average against last week's.
  let rate: ClientSummary['rate'] = null
  const slope = weightRate(trend, today)
  if (slope !== null) rate = { kgPerWeek: slope, basis: 'trend' }
  else {
    const now = meanBetween(weights, shiftDate(today, -6), today, 3), before = meanBetween(weights, shiftDate(today, -13), shiftDate(today, -7), 3)
    if (now !== null && before !== null) rate = { kgPerWeek: now - before, basis: 'weeks' }
  }

  const goal = profile?.goal ?? null
  const band: ClientSummary['band'] = goal && profile && kg ? (() => { const [a, b] = targetRate(goal, profile.experience); return [a * kg, b * kg] as [number, number] })() : null
  const wg = goals.filter((g) => g.kind === 'body_weight' && !g.achievedAt && g.targetDate).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  const weeksLeft = wg?.targetDate ? daysBetween(today, wg.targetDate) / 7 : 0
  const required = wg && kg !== null && weeksLeft > 0 ? (wg.targetValue - kg) / weeksLeft : null
  // The band is the app's usual pace for the goal. A weight goal that needs a faster pace than the band's fast end is shown as such, and the limit
  // is widened to that pace (so she is not told to eat less while on the pace her own goal needs). A goal that needs a slower pace changes nothing.
  const fastEnd = band ? (Math.abs(band[0]) > Math.abs(band[1]) ? band[0] : band[1]) : 0
  const requiredAboveBand = !!(required !== null && band && Math.sign(required) === Math.sign(fastEnd) && Math.abs(required) > Math.abs(fastEnd) + TOL * (kg ?? 0))
  const limits: [number, number] | null = band && requiredAboveBand ? [Math.min(band[0], required!), Math.max(band[1], required!)] : band

  const totals = dayTotals(food)
  const last7 = [...totals.entries()].filter(([d, t]) => d > shiftDate(today, -7) && d <= today && t.kcal >= MIN_LOGGED_KCAL)
  const fTotals = { loggedDays: last7.length, kcal: avg(last7.map(([, t]) => t.kcal)), p: avg(last7.map(([, t]) => t.p)) }

  const done = workouts.filter((w) => w.finishedAt).map((w) => w.date).sort()
  const stepDays = new Map<string, ActivityLog[]>()
  for (const a of activity) if (a.date > shiftDate(today, -7) && a.date <= today) stepDays.set(a.date, [...(stepDays.get(a.date) ?? []), a])
  const stepAvg = avg([...stepDays.values()].map((v) => daySteps(v, profile?.heightCm).total).filter((n) => n > 0))

  const advice = adviceFor({ rate, limits, kg, weighIns7, loggedDays: last7.length, goal })
  return {
    kg, weighIns7, lastWeighIn: sorted.length ? sorted[sorted.length - 1].date : null, rate, band, required, requiredAboveBand,
    food: { ...fTotals, kcal: fTotals.kcal === null ? null : Math.round(fTotals.kcal), p: fTotals.p === null ? null : Math.round(fTotals.p), kcalTarget: settings?.kcal ?? null, pTarget: settings?.p ?? null },
    training: { sessions14: done.filter((d) => d > shiftDate(today, -14) && d <= today).length, last: done.length ? done[done.length - 1] : null },
    steps: { avg: stepAvg === null ? null : Math.round(stepAvg), target: settings?.stepGoal ?? null },
    goal, advice,
  }
}

function adviceFor(a: { rate: ClientSummary['rate']; limits: [number, number] | null; kg: number | null; weighIns7: number; loggedDays: number; goal: Profile['goal'] | null }): Advice {
  if (a.kg === null) return { kind: 'wait', text: 'No weigh-ins yet.' }
  if (a.weighIns7 < 3) return { kind: 'wait', text: `Only ${a.weighIns7} weigh-in${a.weighIns7 === 1 ? '' : 's'} in the last 7 days. Ask for daily weigh-ins, then judge the 7-day average.` }
  if (!a.rate || !a.limits) return { kind: 'wait', text: 'Not enough weeks of weigh-ins for a rate yet. Change nothing for now.' }
  const thin = a.loggedDays < 4 ? ` Food was logged on only ${a.loggedDays} of the last 7 days, so the calories are not reliable; ask for more logging too.` : ''
  const [lo, hi] = a.limits, tol = TOL * a.kg, r = a.rate.kgPerWeek
  const when = a.rate.basis === 'weeks' ? 'This week’s average against last week’s' : 'The 4-week trend'
  if (r >= lo - tol && r <= hi + tol) return { kind: 'on_track', text: `${when} is ${r1(r)} kg a week, inside ${r1(lo)} to ${r1(hi)}. Keep the plan.${thin}` }
  if (r < lo - tol) return { kind: 'eat_more', text: `${when} is ${r1(r)} kg a week, below ${r1(lo)}. Add about ${KCAL_STEP} kcal a day, then wait 2 weeks before changing again.${thin}` }
  return { kind: 'eat_less', text: `${when} is ${r1(r)} kg a week, above ${r1(hi)}. Take about ${KCAL_STEP} kcal a day off, then wait 2 weeks before changing again.${thin}` }
}

export type PlanSummary = { name: string; days: { name: string; exercises: number }[] }
export const plansOf = (recs: ClientRecord[]): PlanSummary[] => rows<Routine>(recs, 'routines').map((r) => ({ name: r.name, days: r.days.map((d) => ({ name: d.name, exercises: d.exercises.length })) }))

export type Suggestion = { kcal: number; p: number; c: number; f: number; tdee: number; paceKgPerWeek: number; bandKgPerWeek: [number, number]; kg: number } | null
/**
 * The app's own calculated numbers for this client under `goal` (the same formulas as the Body tab), as a starting point for the coach.
 * Null until the client has a weight, height, birth date and sex in their profile.
 */
export function suggest(recs: ClientRecord[], goal: Goal, today: string): Suggestion {
  const p = rows<Profile>(recs, 'profile')[0]
  if (!p) return null
  const profile: Profile = { ...DEFAULT_PROFILE, ...p, goal }
  const snap = bodySnapshot({ profile, weights: rows<BodyWeight>(recs, 'bodyWeight'), measurements: rows<Measurement>(recs, 'measurements'), today, loggedDaysPerWeek: null })
  if (!snap.energy || !snap.kg) return null
  const e = snap.energy, [a, b] = targetRate(goal, profile.experience)
  return { kcal: e.targetKcal, p: e.proteinG, c: e.carbs, f: e.fat, tdee: e.tdee, paceKgPerWeek: paceKgPerWeek(e.targetKcal, e.tdee), bandKgPerWeek: [a * snap.kg, b * snap.kg], kg: snap.kg }
}
/** Macros for a calorie figure the coach picked: protein stays, fat and carbs follow the app's split. */
export const macrosFor = (kcal: number, kg: number, p: number) => { const m = splitMacros(kcal, kg, p); return { kcal, p, c: m.carbs, f: m.fat } }

/** The client's profile record (with the "About me" answers), or undefined. */
export const profileOf = (recs: ClientRecord[]) => rows<Profile>(recs, 'profile')[0]

/** The client's newest body-composition report, or null. */
export const bcaOf = (recs: ClientRecord[]) => {
  const m = latestBca(rows<Measurement>(recs, 'measurements'))
  return m?.bca ? { date: m.date, bca: m.bca } : null
}

export const currentOf = (recs: ClientRecord[]) => {
  const st = rows<Settings>(recs, 'settings')[0], pr = rows<Profile>(recs, 'profile')[0]
  const g = recs.find((r) => r.uid === 'goal:coach-weight')?.data as unknown as GoalRec | undefined
  return { settings: st ?? null, goal: pr?.goal ?? null, goalKg: g?.targetValue ?? null, goalDate: g?.targetDate ?? null }
}
