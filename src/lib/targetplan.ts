// "Plan to my target date": the daily calories that would take you from your weight now to your target weight by your date, held inside safe limits.
// This app's own (Estimate). It uses the same 7,700 kcal per kg rule as the Body tab, which is a first-weeks guide: your weight trend overrules it.
import { KCAL_PER_KG, bmi } from './body'
import { kcalFloor } from './adaptive'
import { daysBetween, shiftDate } from './util'

/** Fastest weekly change the plan will aim for, as a share of body weight: the fat-loss band's fast end (1%), and 0.5% when gaining (the beginner's fast end). */
export const MAX_LOSS_PER_WEEK = 0.01
export const MAX_GAIN_PER_WEEK = 0.005
/** Within this many kg of the target there is nothing to plan. */
export const HOLD_KG = 0.5

export type TargetPlan =
  | { status: 'hold' }
  | { status: 'no_date' }
  | { status: 'date_passed' }
  | { status: 'target_too_low'; bmi: number }
  | {
      status: 'on_time' | 'too_fast'
      direction: 'lose' | 'gain'
      kcal: number              // daily calories to eat, rounded to 50
      perDay: number            // kcal a day below (negative) or above (positive) maintenance
      requiredPace: number      // kg a week the date needs (signed)
      pace: number              // kg a week the plan actually gives (signed), equal to requiredPace when on time
      weeks: number             // weeks until the date
      earliestDate: string | null // when the target is reached at `pace`, set when the date is too soon
      limitedBy: 'pace' | 'floor' | null
    }

/**
 * @param tdee maintenance calories (Body tab). @param bmr resting burn, for the calorie floor. @param heightCm only used to refuse a target under BMI 18.5.
 */
export function planToTarget(a: { kg: number; targetKg: number; targetDate: string | null | undefined; today: string; tdee: number; bmr: number | null; heightCm?: number }): TargetPlan {
  const diff = a.targetKg - a.kg
  if (Math.abs(diff) < HOLD_KG) return { status: 'hold' }
  if (!a.targetDate) return { status: 'no_date' }
  const days = daysBetween(a.today, a.targetDate)
  if (days <= 0) return { status: 'date_passed' }
  if (a.heightCm && diff < 0 && bmi(a.targetKg, a.heightCm) < 18.5) return { status: 'target_too_low', bmi: Math.round(bmi(a.targetKg, a.heightCm) * 10) / 10 }

  const direction = diff < 0 ? 'lose' : 'gain'
  const weeks = days / 7
  const requiredPace = diff / weeks
  const cap = (direction === 'lose' ? MAX_LOSS_PER_WEEK : MAX_GAIN_PER_WEEK) * a.kg
  let pace = Math.sign(requiredPace) * Math.min(Math.abs(requiredPace), cap)
  let limitedBy: 'pace' | 'floor' | null = Math.abs(requiredPace) > cap ? 'pace' : null

  let kcal = Math.round((a.tdee + (pace * KCAL_PER_KG) / 7) / 50) * 50
  if (direction === 'lose') {
    const floor = kcalFloor(a.bmr)
    if (kcal < floor) { kcal = floor; limitedBy = 'floor' }
  }
  const perDay = kcal - a.tdee
  pace = (perDay * 7) / KCAL_PER_KG // what the rounded, floored number really gives
  const tooFast = limitedBy !== null && Math.abs(pace) < Math.abs(requiredPace) - 1e-9
  // Rounding to 50 kcal can land slightly off the needed pace; that is still on time.
  const earliestDate = tooFast && Math.sign(pace) === Math.sign(diff) && Math.abs(pace) > 0 ? shiftDate(a.today, Math.ceil((Math.abs(diff) / Math.abs(pace)) * 7)) : null
  return { status: tooFast ? 'too_fast' : 'on_time', direction, kcal, perDay, requiredPace, pace, weeks, earliestDate, limitedBy: tooFast ? limitedBy : null }
}
