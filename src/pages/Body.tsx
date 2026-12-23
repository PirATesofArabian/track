import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { DEFAULT_PROFILE, db, type Bca, type DailyActivity, type Goal, type Measurement, type Profile } from '../lib/db'
import { BAND_LABEL, birthDateError, GOAL_HELP, PROTEIN_PER_KG, GOAL_LABEL, GOAL_ORDER, MEASURE_HELP, MEASURE_KEYS, MEASURE_LABEL, PAL_LABEL, bodySnapshot, paceKgPerWeek, splitMacros, targetRate, type MeasureKey } from '../lib/body'
import { Btn, Card, Chart, Chips, Empty, Field, NumInput, Sheet, Stat, TextInput, inputCls } from '../lib/ui'
import { deleteWithUndo } from '../lib/undo'
import { useCoached, useProfile, useSettings } from '../lib/hooks'
import { finished } from '../lib/perf'
import WeightWhy from './WeightWhy'
import PhotosCard from './Photos'
import { SleepCard, SupplementsCard } from './Recovery'
import { BCA_FIELDS, bcaErrors, bcaLine, bcaMeasurement, latestBca } from '../lib/bca'
import { planToTarget } from '../lib/targetplan'
import { fmtInt, prettyDate, round0, round1, shiftDate, todayStr } from '../lib/util'

const VERDICT: Record<string, string> = { on_track: 'On track', too_fast: 'Too fast', too_slow: 'Too slow', wrong_way: 'Going the wrong way' }

export default function BodyPage() {
  const profile = useProfile()
  const settings = useSettings()
  const weights = useLiveQuery(() => db.bodyWeight.orderBy('date').toArray(), []) ?? []
  const meas = useLiveQuery(() => db.measurements.orderBy('date').toArray(), []) ?? []
  const workouts = useLiveQuery(() => db.workouts.toArray(), []) ?? []
  const [kg, setKg] = useState<number | null>(null)
  const [wdate, setWdate] = useState(todayStr())
  const [sheet, setSheet] = useState<'profile' | 'measure' | 'targets' | 'bca' | null>(null)
  const [editM, setEditM] = useState<Measurement | null>(null)
  const [dial, setDial] = useState<number | null>(null)
  const coached = useCoached()

  const today = todayStr()
  const done = finished(workouts)
  const from = shiftDate(today, -27)
  const logged = done.length ? Math.round((done.filter((w) => w.date >= from).length / 4) * 10) / 10 : null
  const s = bodySnapshot({ profile, weights, measurements: meas, today, loggedDaysPerWeek: logged })
  const missing = [!s.kg && 'a weigh-in', !profile.heightCm && 'height', !profile.birthDate && 'birth date', profile.sex === 'unspecified' && 'sex'].filter(Boolean) as string[]
  const recent = weights.slice(-60)

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="font-semibold">Weight</h3>
          <button className="text-xs text-lime-400 h-8" onClick={() => setSheet('profile')}>Edit profile</button>
        </div>
        <div className="flex gap-2">
          <NumInput value={kg} step="0.1" onChange={setKg} placeholder="kg (morning, after bathroom)" />
          <input type="date" max={today} className={`${inputCls} !w-40`} value={wdate} onChange={(e) => setWdate(e.target.value)} />
          <Btn disabled={!kg} onClick={async () => { await db.bodyWeight.add({ date: wdate, kg: kg! }); setKg(null) }}>Log</Btn>
        </div>
        {s.kg !== null ? (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="7-day avg" value={`${round1(s.kg)} kg`} />
              <Stat label="Latest" value={`${weights[weights.length - 1]?.kg ?? '–'} kg`} sub={weights.length ? prettyDate(weights[weights.length - 1].date) : ''} />
              <Stat label="Rate" value={s.rate ? `${s.rate.kgPerWeek > 0 ? '+' : ''}${round1(s.rate.kgPerWeek * 10) / 10} kg/wk` : '—'} sub={s.rate ? (s.rate.verdict ? VERDICT[s.rate.verdict] : '4-week trend') : 'needs 6 weigh-ins over 2 weeks'} />
            </div>
            <Chart points={recent.map((w) => ({ x: w.date, y: w.kg, label: prettyDate(w.date) }))} trend={s.trend.slice(-60).map((t) => ({ x: t.date, y: t.trendKg }))} color="#38bdf8" unit="kg" />
            <p className="text-xs text-zinc-500">Dashed line = 7-day average, the real direction. Daily weight swings with water and salt.</p>
            {s.rate?.target && <p className="text-xs text-zinc-400">Target pace for “{GOAL_LABEL[profile.goal]}”: {round1(s.rate.target[0] * s.kg * 100) / 100} to {round1(s.rate.target[1] * s.kg * 100) / 100} kg/week.</p>}
          </>
        ) : <Empty>Log your first weigh-in.</Empty>}
        {weights.slice(-5).reverse().map((w) => (
          <div key={w.id} className="flex justify-between text-sm"><span className="text-zinc-400">{prettyDate(w.date)}</span><span>{w.kg} kg <button className="text-zinc-600 ml-2" onClick={() => deleteWithUndo(db.bodyWeight, w.id!, `Removed ${w.kg} kg weigh-in`)}>✕</button></span></div>
        ))}
      </Card>

      <WeightWhy />

      <Card className="space-y-3">
        <h3 className="font-semibold">Body numbers</h3>
        {missing.length > 0 && <p className="text-xs text-amber-300/80">Add {missing.join(', ')} in “Edit profile” to unlock everything.</p>}
        <div className="grid grid-cols-2 gap-2">
          <Stat label="BMI" value={s.bmi ? round1(s.bmi.value) : '—'} sub={s.bmi ? `${BAND_LABEL[s.bmi.band]} · Asian cut-offs: ${BAND_LABEL[s.bmi.asian]}` : 'needs weight + height'} />
          <Stat label="Body fat" value={s.bf ? `${round1(s.bf.pct)}%` : '—'} sub={s.bf ? (s.bf.source === 'navy' ? 'US Navy tape estimate' : 'measured') : 'add waist + neck'} />
          <Stat label="Lean mass" value={s.lean ? `${round1(s.lean)} kg` : '—'} sub={s.bf && s.kg ? `fat ${round1(s.kg - (s.lean ?? 0))} kg` : undefined} />
          <Stat label="FFMI" value={s.ffmi ? round1(s.ffmi.norm) : '—'} sub={s.ffmi ? `raw ${round1(s.ffmi.value)}` : 'needs body fat'} />
          <Stat label="Waist / height" value={s.whtr ? round1(s.whtr * 100) / 100 : '—'} sub={s.whtr ? (s.whtr < 0.5 ? 'below 0.5 — good' : 'aim for under 0.5') : 'needs waist + height'} />
          <Stat label="Age" value={s.age ?? '—'} sub={profile.heightCm ? `${profile.heightCm} cm` : undefined} />
        </div>
        <p className="text-xs text-zinc-500">BMI ignores muscle: at your training it can read high. Waist, body fat and FFMI are better guides.</p>
      </Card>

      <Card className="space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="font-semibold">Measurements</h3>
          <Btn className="h-9" onClick={() => { setEditM({ date: today }); setSheet('measure') }}>+ Add</Btn>
        </div>
        {MEASURE_KEYS.filter((k) => s.measures[k]).length === 0 && <Empty>Waist is the most important one. Measure weekly, same conditions.</Empty>}
        <div className="grid grid-cols-2 gap-2">
          {MEASURE_KEYS.filter((k) => s.measures[k]).map((k) => {
            const hist = meas.filter((m) => m[k] != null)
            const first = hist[0]?.[k] as number | undefined, cur = s.measures[k]!.value
            return <Stat key={k} label={MEASURE_LABEL[k]} value={`${cur} cm`} sub={first !== undefined && hist.length > 1 ? `${cur - first >= 0 ? '+' : ''}${round1(cur - first)} since ${prettyDate(hist[0].date, { day: 'numeric', month: 'short' })}` : prettyDate(s.measures[k]!.date)} />
          })}
        </div>
        {meas.filter((m) => m.waistCm != null).length >= 2 && (
          <>
            <p className="text-xs text-zinc-400 pt-1">Waist trend</p>
            <Chart points={meas.filter((m) => m.waistCm != null).map((m) => ({ x: m.date, y: m.waistCm as number, label: prettyDate(m.date) }))} color="#f472b6" unit="cm" />
          </>
        )}
        {[...meas].filter((m) => !m.bca).reverse().slice(0, 6).map((m) => (
          <button key={m.id} className="w-full flex justify-between text-sm text-left border-t border-zinc-800 pt-2" onClick={() => { setEditM(m); setSheet('measure') }}>
            <span className="text-zinc-400">{prettyDate(m.date)}</span>
            <span className="text-zinc-300 text-xs text-right">{MEASURE_KEYS.filter((k) => m[k] != null).map((k) => `${MEASURE_LABEL[k]} ${m[k]}`).join(' · ')}{m.bodyFatPct != null ? ` · BF ${m.bodyFatPct}%` : ''}</span>
          </button>
        ))}
      </Card>

      <BcaCard meas={meas} onAdd={(m) => { setEditM(m); setSheet('bca') }} />

      <Card className="space-y-2">
        <div className="flex justify-between items-center"><h3 className="font-semibold">Energy & targets</h3>{!coached.length && <button className="text-xs text-lime-400 h-8" onClick={() => setSheet('targets')}>Apply to my goals</button>}</div>
        {coached.length > 0 && <p className="text-xs text-zinc-400">Your goal and targets are set by {coached.join(', ')}. You can see what was changed and when in Account → Log.</p>}
        {!coached.length && <div className="space-y-1.5">
          <p className="text-xs text-zinc-400">What are you training for?</p>
          <Chips value={profile.goalChosen ? profile.goal : (null as unknown as Goal)} onChange={async (v: Goal) => { await db.profile.put({ ...DEFAULT_PROFILE, ...profile, id: 1, goal: v, goalChosen: true }); setSheet('targets') }} options={GOAL_ORDER.map((g) => ({ v: g, label: GOAL_LABEL[g] }))} className="!flex-wrap !overflow-visible" />
          <p className="text-xs text-zinc-500">{profile.goalChosen ? GOAL_HELP[profile.goal] : 'Pick one and your calories and macros are worked out from your current weight. Protein follows your goal’s g-per-kg range, fat is the larger of 0.8 g per kg and 25% of calories, and carbs are what is left.'}</p>
        </div>}
        {s.energy ? (
          <div className="space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Maintenance (TDEE)" value={`${fmtInt(s.energy.tdee)} kcal`} sub={`${s.energy.method === 'mifflin' ? 'Mifflin-St Jeor' : 'Katch-McArdle'} BMR ${fmtInt(s.energy.bmr)}`} />
              <Stat label={`Target · ${GOAL_LABEL[profile.goal]}`} value={`${fmtInt(s.energy.targetKcal)} kcal`} sub={s.energy.adjustment === 0 ? 'maintenance' : `${s.energy.adjustment > 0 ? '+' : '−'}${Math.round(Math.abs(s.energy.adjustment) * 100)}%`} />
              <Stat label={`Protein (${PROTEIN_PER_KG[profile.goal][0]}–${PROTEIN_PER_KG[profile.goal][1]} g/kg)`} value={`${s.energy.proteinG} g`} sub={`${round0(s.energy.protein[0])}–${round0(s.energy.protein[1])} g range`} />
              <Stat label="Carbs / Fat" value={`${s.energy.carbs} g / ${s.energy.fat} g`} sub="fat ≥0.8 g/kg and 25% of kcal" />
            </div>
            <p className="text-xs text-zinc-500">
              BMR {fmtInt(s.energy.bmr)} × {({ sitting: 1.4, mixed: 1.5, on_feet: 1.6, physical: 1.8 })[profile.dailyActivity]} ({PAL_LABEL[profile.dailyActivity].toLowerCase()}) ≈ {fmtInt(s.energy.dailyKcal)}, plus ~{s.energy.trainingKcal} kcal/day for {logged ?? profile.trainingDays} lifting sessions a week → {fmtInt(s.energy.tdee)}.
              These are formulas, not measurements. Your own weight trend over 2–3 weeks is the real test: if it's flat, change intake by about 100–150 kcal.
            </p>
          </div>
        ) : <p className="text-xs text-zinc-500">Needs weight, height, birth date and sex (or body fat) in your profile.</p>}
        {s.energy && s.kg && !coached.length && (() => {
          const e = s.energy, kg = s.kg
          const lo = Math.round((e.tdee * 0.7) / 50) * 50, hi = Math.round((e.tdee * 1.25) / 50) * 50
          const kcal = Math.min(hi, Math.max(lo, dial ?? settings.kcal))
          const pace = paceKgPerWeek(kcal, e.tdee), [ra, rb] = targetRate(profile.goal, profile.experience)
          const protein = e.proteinG, m = splitMacros(kcal, kg, protein)
          const r2 = (v: number) => Math.round(v * 100) / 100
          const wlo = r2(Math.min(ra, rb) * kg), whi = r2(Math.max(ra, rb) * kg)
          const fmtW = (v: number) => `${v > 0 ? '+' : ''}${v}`
          const note = pace >= wlo - 0.05 && pace <= whi + 0.05 ? `Inside the ${fmtW(wlo)} to ${fmtW(whi)} kg/week suggested for “${GOAL_LABEL[profile.goal]}”.`
            : pace < wlo ? `Below the ${fmtW(wlo)} to ${fmtW(whi)} kg/week suggested for this goal. ${whi <= 0 ? 'Larger deficits cost more muscle.' : 'You would be losing weight.'}`
            : `Above the ${fmtW(wlo)} to ${fmtW(whi)} kg/week suggested for this goal. ${wlo >= 0 ? 'More of the surplus ends up as fat.' : 'You would lose fat more slowly, or gain.'}`
          return (
            <div className="space-y-2 border-t border-zinc-800 pt-3">
              <div className="flex justify-between items-baseline"><p className="text-sm font-medium">Daily calories</p><p className="text-lg font-semibold tabular-nums">{fmtInt(kcal)} kcal</p></div>
              <input type="range" className="w-full accent-lime-400" min={lo} max={hi} step={50} value={kcal} onChange={(ev) => setDial(+ev.target.value)} />
              <div className="flex justify-between text-[11px] text-zinc-500"><span>{fmtInt(lo)}</span><span>maintenance {fmtInt(e.tdee)}</span><span>{fmtInt(hi)}</span></div>
              <p className="text-sm">{kcal === e.tdee ? 'Maintenance' : `${kcal > e.tdee ? '+' : '−'}${fmtInt(Math.abs(kcal - e.tdee))} kcal vs maintenance`} → about <b>{pace > 0 ? '+' : ''}{r2(pace)} kg/week</b></p>
              <p className="text-xs text-zinc-400">{note}</p>
              <p className="text-xs text-zinc-400">Protein {protein} g · Carbs {m.carbs} g · Fat {m.fat} g</p>
              <div className="flex gap-2">
                <Btn variant="ghost" className="flex-1" onClick={() => setDial(e.targetKcal)}>Use calculated ({fmtInt(e.targetKcal)})</Btn>
                <Btn className="flex-1" disabled={kcal === settings.kcal && protein === settings.p && m.carbs === settings.c && m.fat === settings.f} onClick={async () => { await db.settings.put({ ...settings, kcal, p: protein, c: m.carbs, f: m.fat }); setDial(null) }}>Save as my goal</Btn>
              </div>
              <p className="text-xs text-zinc-500">How the number is built: Mifflin-St Jeor resting burn (Mifflin et al., 1990) × activity factor + lifting. The pace uses 7,700 kcal per kg of body mass (Wishnofsky, 1958); it overstates change after the first weeks because the body adapts (Hall et al., 2011). Protein per kg follows your goal’s range, the one reported to maximise muscle gain in training (Morton et al., 2018) and to protect it in a deficit (Helms et al., 2014). These are estimates: if your 7-day weight average isn't moving as shown after 2–3 weeks, move the slider by 100–150 kcal.</p>
            </div>
          )
        })()}
      </Card>

      {s.energy && s.kg && !coached.length && <TargetPlanCard kg={s.kg} energy={s.energy} heightCm={profile.heightCm} settings={settings} today={today} />}

      <SupplementsCard />
      <SleepCard />
      <PhotosCard />

      <ProfileSheet open={sheet === 'profile'} onClose={() => setSheet(null)} profile={profile} />
      <BcaSheet open={sheet === 'bca'} onClose={() => setSheet(null)} entry={editM} />
      <MeasureSheet open={sheet === 'measure'} onClose={() => setSheet(null)} entry={editM} sex={profile.sex} />
      <Sheet open={sheet === 'targets'} onClose={() => setSheet(null)} title="Apply targets">
        {s.energy && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-zinc-400">{GOAL_LABEL[profile.goal]} at {round1(s.kg ?? 0)} kg: protein {PROTEIN_PER_KG[profile.goal][0]}–{PROTEIN_PER_KG[profile.goal][1]} g per kg, fat the larger of 0.8 g per kg and 25% of calories, carbs the rest.</p>
            <p>Set daily goals to <b>{fmtInt(s.energy.targetKcal)} kcal</b>, <b>{s.energy.proteinG} g</b> protein, <b>{s.energy.carbs} g</b> carbs and <b>{s.energy.fat} g</b> fat?</p>
            <p className="text-xs text-zinc-500">Current: {settings.kcal} kcal · P{settings.p} C{settings.c} F{settings.f}</p>
            <Btn className="w-full" onClick={async () => { await db.settings.put({ ...settings, kcal: s.energy!.targetKcal, p: s.energy!.proteinG, c: s.energy!.carbs, f: s.energy!.fat }); setSheet(null) }}>Apply</Btn>
          </div>
        )}
      </Sheet>
    </div>
  )
}

/** Calories to reach your weight goal by its date. A suggestion only: nothing changes until you press Apply. Hidden while a coach sets your targets. */
function TargetPlanCard({ kg, energy: e, heightCm, settings, today }: { kg: number; energy: NonNullable<ReturnType<typeof bodySnapshot>['energy']>; heightCm?: number; settings: ReturnType<typeof useSettings>; today: string }) {
  const goal = useLiveQuery(async () => (await db.goals.toArray()).filter((g) => g.kind === 'body_weight' && !g.achievedAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null, [])
  if (!goal) return null
  const plan = planToTarget({ kg, targetKg: goal.targetValue, targetDate: goal.targetDate, today, tdee: e.tdee, bmr: e.bmr, heightCm })
  const dateTxt = goal.targetDate ? prettyDate(goal.targetDate, { day: 'numeric', month: 'short', year: 'numeric' }) : ''
  const r2 = (v: number) => Math.round(v * 100) / 100
  const sg = (v: number) => `${v > 0 ? '+' : ''}${r2(v)}`
  let body: React.ReactNode
  if (plan.status === 'hold') body = <p className="text-sm text-zinc-300">You are within 0.5 kg of {goal.targetValue} kg. Nothing to plan; eat near maintenance ({fmtInt(e.tdee)} kcal).</p>
  else if (plan.status === 'no_date') body = <p className="text-sm text-zinc-300">Add a date to your {goal.targetValue} kg goal (Progress → Goals) and this works out the calories to reach it.</p>
  else if (plan.status === 'date_passed') body = <p className="text-sm text-zinc-300">The date on your {goal.targetValue} kg goal has passed. Pick a new date in Progress → Goals.</p>
  else if (plan.status === 'target_too_low') body = <p className="text-sm text-zinc-300">{goal.targetValue} kg would be a BMI of {plan.bmi}, under 18.5. This will not plan calories towards it. Choose a higher target in Progress → Goals.</p>
  else {
    const m = splitMacros(plan.kcal, kg, e.proteinG)
    const same = plan.kcal === settings.kcal && e.proteinG === settings.p && m.carbs === settings.c && m.fat === settings.f
    body = (
      <div className="space-y-2">
        <div className="flex justify-between items-baseline"><p className="text-sm font-medium">{kg > goal.targetValue ? 'Lose' : 'Gain'} {round1(Math.abs(kg - goal.targetValue))} kg by {dateTxt}</p><p className="text-lg font-semibold tabular-nums">{fmtInt(plan.kcal)} kcal</p></div>
        <p className="text-sm">{plan.perDay === 0 ? 'Maintenance' : `${plan.perDay > 0 ? '+' : '−'}${fmtInt(Math.abs(plan.perDay))} kcal vs maintenance`} → about <b>{sg(plan.pace)} kg/week</b>. The date needs {sg(plan.requiredPace)} kg/week over {round1(plan.weeks)} weeks.</p>
        {plan.status === 'too_fast' && (
          <p className="text-xs text-amber-300">{plan.limitedBy === 'floor' ? 'Going any lower would drop under the calorie floor (your resting burn, never under 1,200).' : `That date needs more than ${plan.direction === 'lose' ? '1%' : '0.5%'} of your body weight a week, which costs muscle when losing and is mostly fat when gaining.`} At this safe number you reach {goal.targetValue} kg around <b>{plan.earliestDate ? prettyDate(plan.earliestDate, { day: 'numeric', month: 'short', year: 'numeric' }) : 'a later date'}</b>. Move the date, or accept the later one.</p>
        )}
        <p className="text-xs text-zinc-400">Protein {e.proteinG} g · Carbs {m.carbs} g · Fat {m.fat} g</p>
        <Btn className="w-full" disabled={same} onClick={async () => { await db.settings.put({ ...settings, kcal: plan.kcal, p: e.proteinG, c: m.carbs, f: m.fat }) }}>{same ? 'This is your goal now' : 'Apply as my daily goals'}</Btn>
      </div>
    )
  }
  return (
    <Card className="space-y-2">
      <h3 className="font-semibold">Plan to my target date</h3>
      {body}
      <p className="text-xs text-zinc-500">Maintenance minus (or plus) the daily calories the date needs, at 7,700 kcal per kg (Wishnofsky, 1958). That figure overstates change after the first weeks (Hall et al., 2011), so watch your 7-day average: if it is not moving as shown after 2–3 weeks, change intake by 100–150 kcal. The limits (1% of body weight a week when losing, 0.5% when gaining, the calorie floor and a BMI of 18.5) are this app's own. Nothing changes until you press Apply.</p>
    </Card>
  )
}

function ProfileSheet({ open, onClose, profile }: { open: boolean; onClose: () => void; profile: Profile }) {
  const [p, setP] = useState<Profile>(profile)
  const [synced, setSynced] = useState(false)
  const [bdBad, setBdBad] = useState(false) // the box holds something that is not a date (half typed, or 30 Feb): its value reads empty
  if (open && !synced) { setP({ ...DEFAULT_PROFILE, ...profile }); setSynced(true) }
  if (!open && synced) { setSynced(false); if (bdBad) setBdBad(false) }
  const settings = useSettings()
  const coached = useCoached()
  const bdErr = bdBad ? 'Enter a real date: day, month and year.' : birthDateError(p.birthDate, todayStr())
  return (
    <Sheet open={open} onClose={onClose} title="Profile">
      <div className="space-y-3">
        <Field label="Sex (for BMR and body-fat formulas)"><Chips value={p.sex} onChange={(v) => setP({ ...p, sex: v })} options={[{ v: 'male', label: 'Male' }, { v: 'female', label: 'Female' }, { v: 'unspecified', label: 'Prefer not to say' }]} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Height (cm)"><NumInput value={p.heightCm} onChange={(v) => setP({ ...p, heightCm: v ?? undefined })} placeholder="185" /></Field>
          <Field label="Birth date"><input type="date" className={inputCls} value={p.birthDate ?? ''} min="1900-01-01" max={todayStr()} onChange={(e) => { setBdBad(e.target.validity.badInput); setP({ ...p, birthDate: e.target.value || undefined }) }} /></Field>
        </div>
        {bdErr && <p className="text-xs text-red-400">{bdErr}</p>}
        {coached.length ? <p className="text-xs text-zinc-400">Your goal ({GOAL_LABEL[p.goal]}) and step goal are set by {coached.join(', ')}.</p> : <Field label="Goal"><Chips value={p.goal} onChange={(v: Goal) => setP({ ...p, goal: v, goalChosen: true })} options={GOAL_ORDER.map((g) => ({ v: g, label: GOAL_LABEL[g] }))} /></Field>}
        <Field label="Daily activity outside the gym"><Chips value={p.dailyActivity} onChange={(v: DailyActivity) => setP({ ...p, dailyActivity: v })} options={(Object.keys(PAL_LABEL) as DailyActivity[]).map((g) => ({ v: g, label: PAL_LABEL[g] }))} /></Field>
        <Field label="Lifting experience"><Chips value={p.experience} onChange={(v) => setP({ ...p, experience: v })} options={[{ v: 'beginner', label: 'Beginner' }, { v: 'intermediate', label: 'Intermediate' }, { v: 'advanced', label: 'Advanced' }]} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Training days / week (used until you've logged 4 weeks)"><NumInput value={p.trainingDays} onChange={(v) => setP({ ...p, trainingDays: v ?? undefined })} /></Field>
          <Field label="Session minutes"><NumInput value={p.sessionMinutes} onChange={(v) => setP({ ...p, sessionMinutes: v ?? undefined })} /></Field>
        </div>
        {!coached.length && <Field label="Daily step goal"><NumInput value={settings.stepGoal} onChange={(v) => v && db.settings.put({ ...settings, stepGoal: v })} /></Field>}
        <Btn className="w-full" disabled={!!bdErr} onClick={async () => { const cur = coached.length ? await db.profile.get(1) : undefined; await db.profile.put({ ...p, id: 1, ...(cur ? { goal: cur.goal, goalChosen: cur.goalChosen } : {}) }); onClose() }}>Save</Btn>
      </div>
    </Sheet>
  )
}

function MeasureSheet({ open, onClose, entry, sex }: { open: boolean; onClose: () => void; entry: Measurement | null; sex: string }) {
  const [m, setM] = useState<Measurement>({ date: todayStr() })
  const [key, setKey] = useState<number | undefined>()
  const id = entry?.id ?? -1
  if (open && key !== id) { setM(entry ?? { date: todayStr() }); setKey(id) }
  if (!open && key !== undefined) setKey(undefined)
  const keys: MeasureKey[] = sex === 'female' ? ['waistCm', 'neckCm', 'hipCm', 'chestCm', 'armCm', 'thighCm', 'calfCm'] : ['waistCm', 'neckCm', 'chestCm', 'armCm', 'thighCm', 'calfCm', 'hipCm']
  const any = keys.some((k) => m[k] != null) || m.bodyFatPct != null
  const bad = (m.bodyFatPct != null && (m.bodyFatPct < 3 || m.bodyFatPct > 60)) || keys.some((k) => m[k] != null && (m[k]! < 10 || m[k]! > 300)) || m.date > todayStr() || m.date < '2000-01-01'
  return (
    <Sheet open={open} onClose={onClose} title={entry?.id ? 'Edit measurements' : 'Add measurements'}>
      <div className="space-y-3">
        <p className="text-xs text-zinc-500">Fill in any you like. Waist + neck give a body-fat estimate.</p>
        <Field label="Date"><input type="date" max={todayStr()} className={inputCls} value={m.date} onChange={(e) => setM({ ...m, date: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-2">
          {keys.map((k) => <Field key={k} label={`${MEASURE_LABEL[k]} (cm)`} hint={MEASURE_HELP[k]}><NumInput value={m[k]} step="0.1" onChange={(v) => setM({ ...m, [k]: v })} /></Field>)}
        </div>
        <Field label="Body fat % (optional — from a scan/scale)"><NumInput value={m.bodyFatPct} step="0.1" onChange={(v) => setM({ ...m, bodyFatPct: v })} /></Field>
        <Field label="Note"><TextInput value={m.note ?? ''} onCommit={(v) => setM({ ...m, note: v })} /></Field>
        {bad && <p className="text-xs text-red-400">Check the numbers: tape measures are 10 to 300 cm, body fat 3 to 60%, and the date cannot be in the future.</p>}
        <div className="flex gap-2">
          <Btn className="flex-1" disabled={!any || bad} onClick={async () => { if (m.id) await db.measurements.put(m); else await db.measurements.add(m); onClose() }}>Save</Btn>
          {entry?.id && <Btn variant="danger" onClick={async () => { onClose(); await deleteWithUndo(db.measurements, entry.id!, 'Measurements deleted') }}>Delete</Btn>}
        </div>
      </div>
    </Sheet>
  )
}

function BcaCard({ meas, onAdd }: { meas: Measurement[]; onAdd: (m: Measurement | null) => void }) {
  const reports = meas.filter((m) => m.bca).sort((a, b) => b.date.localeCompare(a.date) || (b.id ?? 0) - (a.id ?? 0))
  const last = latestBca(meas)
  return (
    <Card className="space-y-2">
      <div className="flex justify-between items-center"><h3 className="font-semibold">Body composition report</h3><Btn className="h-9" onClick={() => onAdd(null)}>+ Add</Btn></div>
      {!last && <p className="text-xs text-zinc-500">From a smart scale or a clinic's BCA printout. Type the numbers you have; leave the rest empty. Your coach can see them if you share with one.</p>}
      {reports.slice(0, 4).map((m) => (
        <button key={m.id} className="w-full text-left border-t border-zinc-800 pt-2 space-y-0.5" onClick={() => onAdd(m)}>
          <span className="flex justify-between text-sm"><span className="text-zinc-400">{prettyDate(m.date, { day: 'numeric', month: 'short', year: 'numeric' })}</span>{m.bca!.device && <span className="text-xs text-zinc-500">{m.bca!.device}</span>}</span>
          <span className="block text-xs text-zinc-300">{bcaLine(m.bca!)}</span>
        </button>
      ))}
    </Card>
  )
}

function BcaSheet({ open, onClose, entry }: { open: boolean; onClose: () => void; entry: Measurement | null }) {
  const [date, setDate] = useState(todayStr())
  const [b, setB] = useState<Bca>({})
  const [key, setKey] = useState<number | undefined>()
  const [tried, setTried] = useState(false)
  const id = entry?.id ?? -1
  if (open && key !== id) { setDate(entry?.bca ? entry.date : todayStr()); setB(entry?.bca ?? {}); setKey(id); setTried(false) }
  if (!open && key !== undefined) setKey(undefined)
  const errs = bcaErrors(b, date, todayStr())
  const edit = !!entry?.bca
  return (
    <Sheet open={open} onClose={onClose} title={edit ? 'Edit report' : 'Add a body composition report'}>
      <div className="space-y-3">
        <p className="text-xs text-zinc-500">Copy the numbers from the report as printed. Each box accepts only a believable value, so a slipped decimal point is caught. Fill in what you have.</p>
        <Field label="Report date"><input type="date" className={inputCls} min="2000-01-01" max={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {tried && errs.date && <p className="text-xs text-red-400">{errs.date}</p>}
        <div className="grid grid-cols-2 gap-2">
          {BCA_FIELDS.map((f) => (
            <Field key={f.key} label={`${f.label}${f.unit ? ` (${f.unit})` : ''}`} hint={f.hint}>
              <NumInput value={b[f.key]} step={f.step} onChange={(v) => setB((o) => { const n = { ...o }; if (v === null) delete n[f.key]; else n[f.key] = v; return n })} />
              {errs[f.key] && <span className="block text-[11px] text-red-400">{errs[f.key]}</span>}
            </Field>
          ))}
        </div>
        <Field label="Device or clinic (optional)"><TextInput value={b.device ?? ''} onCommit={(v) => setB((o) => ({ ...o, device: v }))} placeholder="e.g. InBody, Tanita, clinic name" /></Field>
        {tried && errs._ && <p className="text-xs text-red-400">{errs._}</p>}
        <div className="flex gap-2">
          <Btn className="flex-1" onClick={async () => {
            setTried(true)
            if (Object.keys(errs).length) return
            const row = bcaMeasurement(date, b, entry?.bca ? entry : undefined)
            if (row.id) await db.measurements.put(row); else await db.measurements.add(row)
            onClose()
          }}>Save</Btn>
          {edit && <Btn variant="danger" onClick={async () => { onClose(); await deleteWithUndo(db.measurements, entry!.id!, 'Report deleted') }}>Delete</Btn>}
        </div>
      </div>
    </Sheet>
  )
}
