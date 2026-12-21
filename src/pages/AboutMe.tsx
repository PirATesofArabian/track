import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { DEFAULT_PROFILE, db, type Profile } from '../lib/db'
import { ACCESS, EATING, HEIGHT_RANGE, LUNCH, TEXT_MAX, WEIGHT_RANGE, applyIntake, formOf, intakeErrors, type IntakeForm } from '../lib/intake'
import { Btn, Card, Chips, Field, NumInput, inputCls } from '../lib/ui'
import { prettyDate, todayStr } from '../lib/util'

function Pick<T extends string>({ value, options, onChange }: { value: T | null; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return <Chips<T> value={value as T} options={options} onChange={onChange} className="!flex-wrap !overflow-visible" />
}

/** A question with chips under it. Not a <label>: a label around buttons would rename the first button after the question. */
function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return <div role="group" aria-label={label} className="space-y-1"><p className="text-xs text-zinc-400">{label}</p>{children}</div>
}

/** The client's own intake form. The coach reads it (Account → Clients) but never fills it in; it never sets the goal or targets. */
export default function AboutMe() {
  const row = useLiveQuery(async () => ({ p: await db.profile.get(1) }), [])
  const weighIns = useLiveQuery(() => db.bodyWeight.count(), []) ?? 0
  const [f, setF] = useState<IntakeForm | null>(null)
  const [bdBad, setBdBad] = useState(false) // the date box holds something that is not a date (half typed, 30 Feb): its value reads empty
  const [tried, setTried] = useState(false)
  const [saved, setSaved] = useState('')
  useEffect(() => { if (row && !f) setF(formOf(row.p)) }, [row, f])
  if (!f || !row) return <p className="text-xs text-zinc-500">Loading…</p>

  const today = todayStr()
  const errs = intakeErrors(f, today, weighIns > 0)
  if (bdBad) errs.birthDate = 'Enter a real date: day, month and year.'
  const set = (o: Partial<IntakeForm>) => { setSaved(''); setF({ ...f, ...o }) }
  const show = (k: string) => (tried || (k === 'birthDate' && !!f.birthDate) || bdBad || (['injuries', 'health', 'avoid', 'wants'].includes(k))) && errs[k]
  const Err = ({ k }: { k: string }) => (show(k) ? <p className="text-xs text-red-400" data-err={k}>{errs[k]}</p> : null)

  async function save() {
    setTried(true)
    if (Object.keys(errs).length) { setSaved(''); return }
    await db.transaction('rw', db.profile, db.bodyWeight, async () => {
      const cur: Profile = (await db.profile.get(1)) ?? DEFAULT_PROFILE // read now: a coach may have set the goal meanwhile, and that stays
      await db.profile.put({ ...applyIntake(cur, f!, today), id: 1 })
      if (f!.weightKg !== null) {
        const ex = await db.bodyWeight.where('date').equals(today).first()
        if (ex) await db.bodyWeight.put({ ...ex, kg: f!.weightKg }); else await db.bodyWeight.add({ date: today, kg: f!.weightKg })
      }
    })
    setF({ ...f!, weightKg: null }); setTried(false)
    setSaved('Saved. Your coach can see this now.')
  }

  const at = row.p?.intake?.at
  return (
    <div className="space-y-3">
      <Card className="space-y-1">
        <h3 className="font-semibold">About me</h3>
        <p className="text-xs text-zinc-500">Tell your coach who they are working with. You fill this in yourself; your coach reads it and sets your goal and targets after talking to you.{at ? ` Last saved ${prettyDate(at, { day: 'numeric', month: 'short', year: 'numeric' })}.` : ''}</p>
        <p className="text-xs text-zinc-500">Anyone you share with under My coach can read it, health notes included, together with your weight, food, workouts and steps. Not your photos. It is stored on your own server.</p>
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold text-sm">You</h3>
        <Group label="Sex (used for the metabolism formulas)"><Pick value={f.sex} onChange={(v) => set({ sex: v })} options={[{ v: 'female', label: 'Female' }, { v: 'male', label: 'Male' }]} /></Group>
        <Err k="sex" />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Height (cm)"><NumInput value={f.heightCm} onChange={(v) => set({ heightCm: v })} placeholder="160" /></Field>
          <Field label="Birth date"><input type="date" className={inputCls} value={f.birthDate} min="1900-01-01" max={today} onChange={(e) => { setBdBad(e.target.validity.badInput); set({ birthDate: e.target.value }) }} /></Field>
        </div>
        <Err k="heightCm" /><Err k="birthDate" />
        <Field label="Weight today (kg)" hint={weighIns > 0 ? 'Optional: you already have weigh-ins. Adds or updates today’s.' : `Between ${WEIGHT_RANGE[0]} and ${WEIGHT_RANGE[1]} kg. Weigh in the morning, after the toilet, before eating.`}><NumInput value={f.weightKg} step="0.1" onChange={(v) => set({ weightKg: v })} placeholder="47.5" /></Field>
        <Err k="weightKg" />
        <p className="text-[11px] text-zinc-600">Height {HEIGHT_RANGE[0]} to {HEIGHT_RANGE[1]} cm. These ranges only catch typing mistakes.</p>
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold text-sm">Training</h3>
        <Group label="Have you lifted before?"><Pick value={f.experience} onChange={(v) => set({ experience: v })} options={[{ v: 'beginner', label: 'Never / just started' }, { v: 'intermediate', label: 'On and off' }, { v: 'advanced', label: 'Regularly, 2+ years' }]} /></Group>
        <Err k="experience" />
        <Group label="Where will you train?"><Pick value={f.access} onChange={(v) => set({ access: v })} options={ACCESS} /></Group>
        <Err k="access" />
        <Field label="Days a week you can train (1 to 7)"><NumInput value={f.trainingDays} onChange={(v) => set({ trainingDays: v })} placeholder="3" /></Field>
        <Err k="trainingDays" />
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold text-sm">Food</h3>
        <Group label="How do you eat?"><Pick value={f.eating} onChange={(v) => set({ eating: v })} options={EATING} /></Group>
        <Err k="eating" />
        <Group label="Lunch on a working day"><Pick value={f.lunch} onChange={(v) => set({ lunch: v })} options={LUNCH} /></Group>
        <Err k="lunch" />
        <Field label="Foods you avoid or find hard to eat in big meals (optional)"><textarea className={`${inputCls} h-20 py-2`} value={f.avoid} onChange={(e) => set({ avoid: e.target.value })} /></Field>
        <Err k="avoid" />
      </Card>

      <Card className="space-y-3">
        <h3 className="font-semibold text-sm">Health</h3>
        <Field label="Injuries or pain (optional)"><textarea className={`${inputCls} h-20 py-2`} placeholder="e.g. left knee hurts on deep squats" value={f.injuries} onChange={(e) => set({ injuries: e.target.value })} /></Field>
        <Err k="injuries" />
        <Field label="Health conditions or medicines your coach should know (optional)"><textarea className={`${inputCls} h-20 py-2`} value={f.health} onChange={(e) => set({ health: e.target.value })} /></Field>
        <Err k="health" />
        <Field label="What do you want from this? (optional)"><textarea className={`${inputCls} h-20 py-2`} placeholder="e.g. gain weight, look more toned by August" value={f.wants} onChange={(e) => set({ wants: e.target.value })} /></Field>
        <Err k="wants" />
        <p className="text-[11px] text-zinc-600">Up to {TEXT_MAX} characters each. A coach is not a doctor: for pain or a medical condition, see one.</p>
      </Card>

      {tried && Object.keys(errs).length > 0 && <p className="text-xs text-red-400">Some answers need fixing ({Object.keys(errs).length}). They are marked above.</p>}
      {saved && <p className="text-sm text-lime-400">{saved}</p>}
      <Btn className="w-full" onClick={save}>Save</Btn>
    </div>
  )
}
