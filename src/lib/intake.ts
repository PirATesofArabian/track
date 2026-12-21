// "About me": what a client tells their coach. Every field is checked here, so the same rules can be tested without a browser: scripts/intake-check.ts.
// The ranges only catch typos (170 typed as 1700, a weight in the wrong unit). They are not medical limits.
import { birthDateError } from './body'
import type { Intake, Profile } from './db'

export const TEXT_MAX = 300
export const HEIGHT_RANGE = [100, 250] as const
export const WEIGHT_RANGE = [20, 300] as const

export const EATING: { v: NonNullable<Intake['eating']>; label: string }[] = [{ v: 'nonveg', label: 'Non-veg' }, { v: 'egg', label: 'Vegetarian + eggs' }, { v: 'veg', label: 'Vegetarian' }, { v: 'vegan', label: 'Vegan' }]
export const LUNCH: { v: NonNullable<Intake['lunch']>; label: string }[] = [{ v: 'home', label: 'From home' }, { v: 'order', label: 'Order or buy' }, { v: 'canteen', label: 'Canteen / office' }, { v: 'varies', label: 'Varies' }]
export const ACCESS: { v: NonNullable<Intake['access']>; label: string }[] = [{ v: 'gym', label: 'Gym' }, { v: 'home', label: 'Home equipment' }, { v: 'none', label: 'No equipment' }]
const label = <T extends string>(list: { v: T; label: string }[], v: T | undefined) => list.find((o) => o.v === v)?.label

/** What the form holds while it is being filled in. null = not chosen or typed yet. */
export type IntakeForm = {
  sex: 'male' | 'female' | null
  heightCm: number | null
  birthDate: string
  weightKg: number | null
  experience: Profile['experience'] | null
  trainingDays: number | null
  eating: NonNullable<Intake['eating']> | null
  lunch: NonNullable<Intake['lunch']> | null
  access: NonNullable<Intake['access']> | null
  injuries: string
  health: string
  avoid: string
  wants: string
}

export const TEXT_FIELDS = ['injuries', 'health', 'avoid', 'wants'] as const
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/
const num = (v: number | null) => typeof v === 'number' && Number.isFinite(v)

/** Why the form cannot be saved, by field. `hasWeight`: the person already has a weigh-in, so a new one is optional. Empty object = fine. */
export function intakeErrors(f: IntakeForm, today: string, hasWeight: boolean): Record<string, string> {
  const e: Record<string, string> = {}
  if (!f.sex) e.sex = 'Choose female or male. The app needs it for the metabolism formulas.'
  if (!num(f.heightCm)) e.heightCm = 'Enter your height in cm.'
  else if (f.heightCm! < HEIGHT_RANGE[0] || f.heightCm! > HEIGHT_RANGE[1]) e.heightCm = `Height should be ${HEIGHT_RANGE[0]} to ${HEIGHT_RANGE[1]} cm.`
  if (!f.birthDate) e.birthDate = 'Enter your birth date.'
  else { const b = birthDateError(f.birthDate, today); if (b) e.birthDate = b }
  if (f.weightKg === null) { if (!hasWeight) e.weightKg = 'Enter your weight today in kg.' }
  else if (!num(f.weightKg) || f.weightKg < WEIGHT_RANGE[0] || f.weightKg > WEIGHT_RANGE[1]) e.weightKg = `Weight should be ${WEIGHT_RANGE[0]} to ${WEIGHT_RANGE[1]} kg.`
  if (!f.experience) e.experience = 'Choose your lifting experience.'
  if (!num(f.trainingDays)) e.trainingDays = 'How many days a week can you train?'
  else if (!Number.isInteger(f.trainingDays) || f.trainingDays! < 1 || f.trainingDays! > 7) e.trainingDays = 'Training days is a whole number from 1 to 7.'
  if (!f.eating) e.eating = 'Choose how you eat.'
  if (!f.lunch) e.lunch = 'Choose how you usually get lunch.'
  if (!f.access) e.access = 'Choose where you train.'
  for (const k of TEXT_FIELDS) {
    const t = f[k]
    if (t.trim().length > TEXT_MAX) e[k] = `Keep this under ${TEXT_MAX} characters (it is ${t.trim().length}).`
    else if (CONTROL.test(t)) e[k] = 'This has a character that cannot be saved.'
  }
  return e
}

/** The profile to store: everything else on it (goal, activity, …) is kept as it is. Call only when intakeErrors is empty. */
export function applyIntake(cur: Profile, f: IntakeForm, today: string): Profile {
  const intake: Intake = { eating: f.eating!, lunch: f.lunch!, access: f.access!, at: today }
  for (const k of TEXT_FIELDS) { const t = f[k].trim().replace(/\r\n?/g, '\n'); if (t) intake[k] = t }
  return { ...cur, sex: f.sex!, heightCm: f.heightCm!, birthDate: f.birthDate, experience: f.experience!, trainingDays: f.trainingDays!, intake }
}

/** The form for a stored profile. Choices the app only defaults (sex, experience, days) start empty until the person has filled this in once. */
export function formOf(p: Profile | undefined): IntakeForm {
  const done = !!p?.intake?.at
  return {
    sex: done && (p!.sex === 'male' || p!.sex === 'female') ? p!.sex : null,
    heightCm: p?.heightCm ?? null, birthDate: p?.birthDate ?? '', weightKg: null,
    experience: done ? p!.experience : null, trainingDays: done ? p!.trainingDays ?? null : null,
    eating: p?.intake?.eating ?? null, lunch: p?.intake?.lunch ?? null, access: p?.intake?.access ?? null,
    injuries: p?.intake?.injuries ?? '', health: p?.intake?.health ?? '', avoid: p?.intake?.avoid ?? '', wants: p?.intake?.wants ?? '',
  }
}

/** Label and value pairs for the coach's client card. Empty texts read "none given". */
export function intakeLines(p: Profile | undefined): [string, string][] {
  const i = p?.intake
  if (!p || !i?.at) return []
  const none = (t?: string) => t || 'none given'
  return [
    ['Eats', label(EATING, i.eating) ?? 'not given'],
    ['Lunch', label(LUNCH, i.lunch) ?? 'not given'],
    ['Trains', label(ACCESS, i.access) ?? 'not given'],
    ['Lifting', `${p.experience}${p.trainingDays ? ` · ${p.trainingDays} days a week` : ''}`],
    ['Injuries', none(i.injuries)],
    ['Health and medicines', none(i.health)],
    ['Avoids', none(i.avoid)],
    ['Wants', none(i.wants)],
  ]
}
