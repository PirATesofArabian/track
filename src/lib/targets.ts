// Targets change over time, and a past day must keep the targets it had. Settings holds today's numbers; `history` holds the earlier ones.
import type { Settings, TargetStep } from './db'

export const TARGET_KEYS = ['kcal', 'p', 'c', 'f', 'waterGoal', 'stepGoal'] as const
const BEGINNING = '0000-00-00' // the first step covers every day before the first change

const pick = (s: Settings): Omit<TargetStep, 'from'> => ({ kcal: s.kcal, p: s.p, c: s.c, f: s.f, waterGoal: s.waterGoal, stepGoal: s.stepGoal })
const differ = (a: Settings, b: Settings) => TARGET_KEYS.some((k) => a[k] !== b[k])

/** The history to store when `old` becomes `next` on `today`, or null when no target changed. The new targets count from `today` only. */
export function historyAfter(old: Settings, next: Settings, today: string): TargetStep[] | null {
  if (!differ(old, next)) return null
  const before = old.history?.length ? old.history : [{ from: BEGINNING, ...pick(old) }]
  return [...before.filter((h) => h.from < today), { from: today, ...pick(next) }]
}

/** Settings as they stood on `date`: today's numbers for today and after, the recorded ones for earlier days. */
export function targetsOn(s: Settings, date: string): Settings {
  const h = s.history
  if (!h?.length || date >= h[h.length - 1].from) return s
  let step = h[0]
  for (const x of h) if (x.from <= date) step = x
  const { from: _from, ...t } = step
  return { ...s, ...t }
}
