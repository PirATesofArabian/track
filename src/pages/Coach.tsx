import { Fragment, useCallback, useEffect, useState } from 'react'
import { clientData, coachRevert, coachSet, dropClient, getAccount, getCoaches, getLog, shareWith, stopSharing, type ClientRecords, type CoachValues, type Level, type LogEntry, type Shares } from '../lib/account'
import { bcaLine } from '../lib/bca'
import { bcaOf, currentOf, macrosFor, plansOf, profileOf, suggest, summarize, type ClientSummary, type PlanSummary } from '../lib/coach'
import { GOAL_HELP, GOAL_LABEL, GOAL_ORDER } from '../lib/body'
import type { Goal } from '../lib/db'
import { intakeLines } from '../lib/intake'
import { Btn, Card, Chips, Empty, Field, NumInput, Sheet, inputCls } from '../lib/ui'
import { prettyDate, todayStr } from '../lib/util'

const TONE = { wait: 'text-zinc-300', on_track: 'text-lime-400', eat_more: 'text-amber-300', eat_less: 'text-amber-300' } as const
const when = (ms: number) => new Date(ms * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

// ───────── my coach (the client's side) ─────────
export function ShareTab({ shares, reload }: { shares: Shares | null; reload: () => Promise<void> }) {
  const acct = getAccount()!
  const [coach, setCoach] = useState('')
  const [level, setLevel] = useState<Level>('manage')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [coaches, setCoaches] = useState<string[] | null>(null)
  const token = acct.token // getAccount() is a new object on every render, so depending on it would ask the server again and again
  useEffect(() => { getCoaches(getAccount()!).then(setCoaches).catch((e) => setErr((e as Error).message)) }, [token])
  const free = (coaches ?? []).filter((c) => !shares?.sharedWith.some((s) => s.name === c)) // already chosen ones are listed above
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await f(); await reload() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Share with a coach</h3>
      <p className="text-xs text-zinc-500">Your coach can read your weight, food, workouts, steps, measurements, plan, goals and profile. Not your photos, notes, pain log or reports. They cannot change your food or workout logs.</p>
      <p className="text-xs text-zinc-500"><b className="text-zinc-300">View</b>: read only. <b className="text-zinc-300">Manage</b>: your coach also sets your goal, calories, macros, steps, water and weight goal. Those tools are then hidden on your side, and every change shows in the Log with who made it.</p>
      {shares?.sharedWith.map((c) => (
        <div key={c.name} className="flex justify-between items-center text-sm gap-2">
          <span>{c.name} <span className="text-xs text-zinc-500">· {c.level === 'manage' ? 'manages your targets' : 'view only'}</span></span>
          <div className="flex gap-1 shrink-0">
            <Btn variant="ghost" className="h-9 !px-3" disabled={busy} onClick={() => run(() => shareWith(acct, c.name, c.level === 'manage' ? 'view' : 'manage'))}>{c.level === 'manage' ? 'Make view only' : 'Let them manage'}</Btn>
            <Btn variant="danger" className="h-9 !px-3" disabled={busy} onClick={() => run(() => stopSharing(acct, c.name))}>Stop</Btn>
          </div>
        </div>
      ))}
      <div className="space-y-2 border-t border-zinc-800 pt-3">
        {coaches && !free.length
          ? <p className="text-xs text-zinc-500">{coaches.length ? 'You have chosen every coach there is.' : 'No coaches are set up on this server yet.'}</p>
          : <select className={inputCls} aria-label="Choose a coach" value={coach} disabled={!coaches} onChange={(e) => setCoach(e.target.value)}>
              <option value="">{coaches ? 'Choose a coach…' : 'Loading…'}</option>
              {free.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>}
        <Chips<Level> value={level} onChange={setLevel} options={[{ v: 'manage', label: 'They set my targets' }, { v: 'view', label: 'View only' }]} />
        <Btn className="w-full" disabled={busy || !coach.trim()} onClick={() => run(async () => { await shareWith(acct, coach.trim(), level); setCoach('') })}>Share</Btn>
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
    </Card>
  )
}

// ───────── clients (the coach's side) ─────────
export function Clients({ shares, reload }: { shares: Shares | null; reload: () => Promise<void> }) {
  const acct = getAccount()!
  if (!shares) return <p className="text-xs text-zinc-500">Loading…</p>
  if (!shares.clients.length) return <Empty>No one has shared with you yet. Give your username to a client; they add it under Account → My coach.</Empty>
  return <>{shares.clients.map((c) => <Client key={c.name} name={c.name} level={c.level} onDrop={async () => { await dropClient(acct, c.name); await reload() }} />)}</>
}

function Client({ name, level, onDrop }: { name: string; level: Level; onDrop: () => void }) {
  const [data, setData] = useState<ClientRecords | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(false)
  const load = useCallback(() => { const a = getAccount(); if (a) clientData(a, name).then(setData).catch((e) => setErr((e as Error).message)) }, [name])
  useEffect(load, [load])
  const s: ClientSummary | null = data ? summarize(data.records, todayStr()) : null
  const plans: PlanSummary[] = data ? plansOf(data.records) : []
  const now = data ? currentOf(data.records) : null
  const report = data ? bcaOf(data.records) : null
  const about = data ? intakeLines(profileOf(data.records)) : []
  return (
    <Card className="space-y-2">
      <div className="flex justify-between items-start">
        <div><h3 className="font-semibold">{name}</h3><p className="text-[11px] text-zinc-500">{level === 'manage' ? 'You set their goal and targets' : 'View only'}</p></div>
        <button className="text-xs text-zinc-500 h-8" onClick={() => confirm(`Remove ${name} from your clients? They can share again.`) && onDrop()}>Remove</button>
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
      {!s && !err && <p className="text-xs text-zinc-500">Loading…</p>}
      {s && now && (
        <>
          <p className={`text-sm ${TONE[s.advice.kind]}`}>{s.advice.text}</p>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <span className="text-zinc-500">Goal</span><span>{now.goal ? GOAL_LABEL[now.goal] : 'not set'}</span>
            <span className="text-zinc-500">Targets</span><span>{now.settings ? `${now.settings.kcal} kcal · P${now.settings.p} C${now.settings.c} F${now.settings.f}` : 'defaults'}</span>
            <span className="text-zinc-500">Steps · water</span><span>{now.settings ? `${now.settings.stepGoal.toLocaleString('en-IN')} · ${now.settings.waterGoal} ml` : 'defaults'}</span>
            {now.goalKg !== null && <><span className="text-zinc-500">Weight goal</span><span>{now.goalKg} kg{now.goalDate ? ` by ${prettyDate(now.goalDate, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</span></>}
            <span className="text-zinc-500">Weight (7-day avg)</span><span>{s.kg === null ? 'none' : `${s.kg.toFixed(1)} kg`}</span>
            <span className="text-zinc-500">Last weigh-in</span><span>{s.lastWeighIn ? prettyDate(s.lastWeighIn) : 'none'} · {s.weighIns7} this week</span>
            <span className="text-zinc-500">Change</span><span>{s.rate ? `${s.rate.kgPerWeek > 0 ? '+' : ''}${s.rate.kgPerWeek.toFixed(2)} kg/wk` : 'not enough yet'}</span>
            <span className="text-zinc-500">Usual pace</span><span>{s.band ? `${s.band[0].toFixed(2)} to ${s.band[1].toFixed(2)} kg/wk` : 'needs goal and profile'}</span>
            {s.required !== null && <><span className="text-zinc-500">Goal needs</span><span>{s.required.toFixed(2)} kg/wk{s.requiredAboveBand ? ' (faster than usual, so some will be fat)' : ''}</span></>}
            <span className="text-zinc-500">Food, 7 days</span><span>{s.food.kcal === null ? 'no data' : `${s.food.kcal.toLocaleString('en-IN')} kcal`}{s.food.kcalTarget ? ` of ${s.food.kcalTarget}` : ''} · {s.food.loggedDays} days logged</span>
            <span className="text-zinc-500">Protein</span><span>{s.food.p === null ? 'no data' : `${s.food.p} g`}{s.food.pTarget ? ` of ${s.food.pTarget}` : ''}</span>
            <span className="text-zinc-500">Training</span><span>{s.training.sessions14} in 14 days{s.training.last ? ` · last ${prettyDate(s.training.last)}` : ''}</span>
            <span className="text-zinc-500">Steps</span><span>{s.steps.avg === null ? 'no data' : s.steps.avg.toLocaleString('en-IN')}{s.steps.target ? ` of ${s.steps.target.toLocaleString('en-IN')}` : ''}</span>
          </div>
          {data && (about.length ? (
            <div className="rounded-xl bg-zinc-800/50 p-3 space-y-1">
              <p className="text-xs text-zinc-400 font-medium">About {name} <span className="text-zinc-600 font-normal">(they filled this in)</span></p>
              <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">{about.map(([k, v]) => <Fragment key={k}><span className="text-zinc-500">{k}</span><span className="whitespace-pre-line break-words">{v}</span></Fragment>)}</div>
            </div>
          ) : <p className="text-xs text-zinc-500">{name} has not filled in About me yet.</p>)}
          {report && <p className="text-xs text-zinc-400">Body composition report, {prettyDate(report.date, { day: 'numeric', month: 'short', year: 'numeric' })}: {bcaLine(report.bca)}</p>}
          {plans.map((p) => <p key={p.name} className="text-xs text-zinc-500">Plan: {p.name}: {p.days.map((d) => `${d.name} (${d.exercises})`).join(', ')}</p>)}
          {level === 'manage' && <Btn className="w-full" onClick={() => setOpen(true)}>Set goal and targets</Btn>}
          {open && data && <SetSheet name={name} data={data} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load() }} />}
        </>
      )}
    </Card>
  )
}

/** The coach's form. It starts from what is set now; "Calculate" fills the app's own numbers for the chosen goal as a starting point, to adjust after the discussion. */
function SetSheet({ name, data, onClose, onDone }: { name: string; data: ClientRecords; onClose: () => void; onDone: () => void }) {
  const now = currentOf(data.records)
  const [goal, setGoal] = useState<Goal | null>((now.goal as Goal | null) ?? null)
  const [v, setV] = useState({ kcal: now.settings?.kcal ?? null, p: now.settings?.p ?? null, c: now.settings?.c ?? null, f: now.settings?.f ?? null, stepGoal: now.settings?.stepGoal ?? null, waterGoal: now.settings?.waterGoal ?? null, goalKg: now.goalKg, goalDate: now.goalDate ?? '' } as Record<string, number | string | null>)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const sug = goal ? suggest(data.records, goal, todayStr()) : null
  const set = (k: string, x: number | string | null) => setV((o) => ({ ...o, [k]: x }))
  const num = (k: string) => (v[k] as number | null)

  function calc() { if (sug) setV((o) => ({ ...o, kcal: sug.kcal, p: sug.p, c: sug.c, f: sug.f })) }
  function fromKcal(kcal: number | null) {
    const kg = sug?.kg
    if (kcal && kg && num('p')) { const m = macrosFor(kcal, kg, num('p')!); setV((o) => ({ ...o, kcal, c: m.c, f: m.f })) } else set('kcal', kcal)
  }
  async function save() {
    const out: CoachValues = {}
    if (goal && goal !== now.goal) out.goal = goal
    for (const k of ['kcal', 'p', 'c', 'f', 'stepGoal', 'waterGoal'] as const) if (num(k) !== null && num(k) !== now.settings?.[k]) out[k] = num(k)!
    if (num('goalKg') !== null && (num('goalKg') !== now.goalKg)) out.goalKg = num('goalKg')!
    if ((v.goalDate || null) !== now.goalDate && (v.goalDate || num('goalKg') !== null)) out.goalDate = (v.goalDate as string) || null
    if (!Object.keys(out).length) { setErr('Nothing is different from what is set now.'); return }
    setBusy(true); setErr('')
    try { await coachSet(getAccount()!, name, out, note.trim(), todayStr()); onDone() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Sheet open onClose={onClose} title={`Set for ${name}`}>
      <div className="space-y-3">
        <Field label="Goal"><Chips<Goal> value={goal as Goal} onChange={setGoal} options={GOAL_ORDER.map((g) => ({ v: g, label: GOAL_LABEL[g] }))} className="!flex-wrap !overflow-visible" /></Field>
        {goal && <p className="text-xs text-zinc-500">{GOAL_HELP[goal]}</p>}
        {sug && (
          <div className="rounded-xl bg-zinc-800/60 p-3 space-y-1.5">
            <p className="text-xs text-zinc-300">The app works out {sug.kcal} kcal · P{sug.p} C{sug.c} F{sug.f} for {GOAL_LABEL[goal!]} at {sug.kg.toFixed(1)} kg (maintenance about {sug.tdee}). That is {sug.paceKgPerWeek > 0 ? '+' : ''}{sug.paceKgPerWeek.toFixed(2)} kg a week; the usual pace for this goal is {sug.bandKgPerWeek[0].toFixed(2)} to {sug.bandKgPerWeek[1].toFixed(2)}.</p>
            <Btn variant="ghost" className="h-9 text-xs" onClick={calc}>Fill in these numbers</Btn>
          </div>
        )}
        {goal && !sug && <p className="text-xs text-amber-300/80">No calculation yet: it needs their weight, height, birth date and sex. Type the numbers you want.</p>}
        <div className="grid grid-cols-2 gap-2">
          <Field label="Calories"><NumInput value={num('kcal')} onChange={fromKcal} /></Field>
          <Field label="Protein g"><NumInput value={num('p')} onChange={(x) => set('p', x)} /></Field>
          <Field label="Carbs g"><NumInput value={num('c')} onChange={(x) => set('c', x)} /></Field>
          <Field label="Fat g"><NumInput value={num('f')} onChange={(x) => set('f', x)} /></Field>
          <Field label="Steps"><NumInput value={num('stepGoal')} onChange={(x) => set('stepGoal', x)} /></Field>
          <Field label="Water ml"><NumInput value={num('waterGoal')} onChange={(x) => set('waterGoal', x)} /></Field>
          <Field label="Weight goal kg"><NumInput value={num('goalKg')} step="0.5" onChange={(x) => set('goalKg', x)} /></Field>
          <Field label="By"><input type="date" className={inputCls} value={(v.goalDate as string) ?? ''} onChange={(e) => set('goalDate', e.target.value)} /></Field>
        </div>
        <p className="text-[11px] text-zinc-500">Changing calories fills carbs and fat from the app's split once you have chosen a goal; edit them after if you want something else. This counts from today; their earlier days keep the targets they had.</p>
        <Field label="Note (they see it in the Log)"><input className={inputCls} maxLength={200} placeholder="e.g. after our call on Sunday" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {err && <p className="text-xs text-red-400">{err}</p>}
        <Btn className="w-full" disabled={busy} onClick={save}>Save for {name}</Btn>
      </div>
    </Sheet>
  )
}

// ───────── the log ─────────
export function LogTab({ shares }: { shares: Shares | null }) {
  const clients = shares?.clients ?? []
  const [who, setWho] = useState<string>('me')
  return (
    <div className="space-y-3">
      {clients.length > 0 && <Chips<string> value={who} onChange={setWho} options={[{ v: 'me', label: 'My log' }, ...clients.map((c) => ({ v: c.name, label: c.name }))]} />}
      <LogList key={who} client={who === 'me' ? undefined : who} />
    </div>
  )
}

function LogList({ client }: { client?: string }) {
  const [log, setLog] = useState<LogEntry[] | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => { const a = getAccount(); if (a) getLog(a, client).then(setLog).catch((e) => setErr((e as Error).message)) }, [client])
  useEffect(load, [load])
  async function revert(e: LogEntry) {
    if (!confirm(`Put this back?\n\n${e.summary}`)) return
    try { await coachRevert(getAccount()!, client!, e.id, todayStr()); load() } catch (x) { setErr((x as Error).message) }
  }
  return (
    <Card className="space-y-3">
      <div><h3 className="font-semibold">{client ? `Changes to ${client}'s goals and targets` : 'Changes to your goals and targets'}</h3><p className="text-xs text-zinc-500">Goal, calories, macros, steps, water and weight goal: who changed them and when. Food and workout logging is not here.</p></div>
      {err && <p className="text-xs text-red-400">{err}</p>}
      {!log && !err && <p className="text-xs text-zinc-500">Loading…</p>}
      {log && !log.length && <p className="text-sm text-zinc-500">Nothing has been changed yet.</p>}
      {log?.map((e) => (
        <div key={e.id} className={`border-t border-zinc-800 pt-2 space-y-0.5 ${e.revertedBy ? 'opacity-60' : ''}`}>
          <div className="flex justify-between gap-2 text-xs"><span className="text-zinc-400">{when(e.at)}</span><span className={e.kind === 'coach' ? 'text-lime-400' : e.kind === 'revert' ? 'text-amber-300' : 'text-zinc-500'}>{e.kind === 'self' ? `${e.by} (themselves)` : e.kind === 'revert' ? `${e.by} put back` : e.by}</span></div>
          <p className="text-sm">{e.summary}</p>
          {e.note && <p className="text-xs text-zinc-500">“{e.note}”</p>}
          {e.revertedBy && <p className="text-xs text-zinc-500">Put back by {e.revertedBy}, {when(e.revertedAt!)}.</p>}
          {e.canRevert && <button className="text-xs text-lime-400 h-8" onClick={() => revert(e)}>Put this back</button>}
        </div>
      ))}
    </Card>
  )
}
