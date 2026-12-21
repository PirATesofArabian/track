// A body-composition (BCA) report is typed in field by field: reading numbers off a photo of a printout is unreliable.
// The ranges only catch typos (a misplaced decimal point, a wrong unit). They are not medical limits.
import type { Bca, Measurement } from './db'

export type BcaKey = Exclude<keyof Bca, 'device'>
export const BCA_FIELDS: { key: BcaKey; label: string; unit: string; min: number; max: number; step: string; whole?: boolean; hint?: string }[] = [
  { key: 'bodyFatPct', label: 'Body fat', unit: '%', min: 3, max: 60, step: '0.1', hint: 'Used as your measured body fat for 60 days' },
  { key: 'skeletalMuscleKg', label: 'Skeletal muscle mass', unit: 'kg', min: 5, max: 80, step: '0.1' },
  { key: 'fatMassKg', label: 'Body fat mass', unit: 'kg', min: 1, max: 150, step: '0.1' },
  { key: 'weightKg', label: 'Weight on the report', unit: 'kg', min: 20, max: 300, step: '0.1' },
  { key: 'visceralFat', label: 'Visceral fat level', unit: '', min: 1, max: 59, step: '0.5', hint: 'The scale’s own level, not kg' },
  { key: 'bodyWaterPct', label: 'Body water', unit: '%', min: 30, max: 75, step: '0.1' },
  { key: 'bmr', label: 'BMR on the report', unit: 'kcal', min: 600, max: 4000, step: '1', whole: true },
  { key: 'metabolicAge', label: 'Metabolic age', unit: 'years', min: 8, max: 100, step: '1', whole: true },
  { key: 'boneMassKg', label: 'Bone mass', unit: 'kg', min: 0.5, max: 8, step: '0.1' },
]

/** Why a value cannot be right, by field. A report needs a real date (not future, 2000 or later) and at least one number. Empty object = fine. */
export function bcaErrors(b: Bca, date: string, today: string): Record<string, string> {
  const e: Record<string, string> = {}
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(date).getTime())) e.date = 'Enter the report date.'
  else if (date > today) e.date = 'The report cannot be dated in the future.'
  else if (date < '2000-01-01') e.date = 'Check the year.'
  let any = false
  for (const f of BCA_FIELDS) {
    const v = b[f.key]
    if (v === undefined || v === null) continue
    any = true
    if (typeof v !== 'number' || !Number.isFinite(v) || v < f.min || v > f.max) e[f.key] = `${f.label} should be ${f.min} to ${f.max}${f.unit ? ' ' + f.unit : ''}.`
    else if (f.whole && !Number.isInteger(v)) e[f.key] = `${f.label} is a whole number.`
  }
  if (!any && !e.date) e._ = 'Fill in at least one number from the report.'
  return e
}

/** The measurement row to store: only the filled numbers, with body fat % copied to `bodyFatPct` so the Body tab uses it. */
export function bcaMeasurement(date: string, b: Bca, existing?: Measurement): Measurement {
  const clean: Bca = {}
  for (const f of BCA_FIELDS) { const v = b[f.key]; if (typeof v === 'number') clean[f.key] = v }
  const device = b.device?.trim()
  if (device) clean.device = device.slice(0, 40)
  return { ...(existing ?? {}), date, bca: clean, bodyFatPct: clean.bodyFatPct ?? null }
}

/** The newest report in a list of measurements, or null. */
export const latestBca = (ms: Measurement[]): Measurement | null =>
  [...ms].filter((m) => m.bca).sort((a, b) => b.date.localeCompare(a.date) || (b.id ?? 0) - (a.id ?? 0))[0] ?? null

/** One line for a list: "Body fat 24.5% · Skeletal muscle mass 19.2 kg · …". */
export const bcaLine = (b: Bca) => BCA_FIELDS.filter((f) => typeof b[f.key] === 'number').map((f) => `${f.label} ${b[f.key]}${f.unit ? (f.unit === '%' ? '%' : ' ' + f.unit) : ''}`).join(' · ')
