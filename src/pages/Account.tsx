import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { AccessHelp } from '../lib/access'
import { adminAddUser, adminUsers, visitStats, type AddedUser, type VisitStats, getShares, isAdminView, leaveGuest, setView, type Account, type AdminUser, type Shares } from '../lib/account'
import { db } from '../lib/db'
import { useAuth, useCoached } from '../lib/hooks'
import { lastSynced, signOutSafely, syncNow, useSyncStatus } from '../lib/sync'
import { Btn, Card, Chips, inputCls } from '../lib/ui'
import AboutMe from './AboutMe'
import { PasswordForm } from './Password'
import { Clients, LogTab, ShareTab } from './Coach'

type Tab = 'home' | 'about' | 'coach' | 'clients' | 'log' | 'users' | 'password'

export default function AccountPage() {
  const { acct } = useAuth()
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Account</h1>
      {acct ? <SignedIn acct={acct} /> : <Guest />}
    </div>
  )
}

// ───────── trying the app without an account ─────────
function Guest() {
  return (
    <Card className="space-y-3 !p-5 text-center">
      <div className="mx-auto h-14 w-14 rounded-2xl bg-zinc-800 text-2xl flex items-center justify-center">👤</div>
      <h2 className="text-lg font-semibold">You are using the app without an account</h2>
      <p className="text-xs text-amber-300/90">Your data is saved only in this browser. It can be lost if you clear your browser data, change phone, or leave the app unopened for a while.</p>
      <p className="text-xs text-zinc-500">An account adds a copy on the server, sync between devices and a coach. What you have logged here is kept when you sign in.</p>
      <Btn className="w-full" onClick={leaveGuest}>Sign in or create an account</Btn>
      <div className="text-left"><AccessHelp lead="Don't have one?" /></div>
    </Card>
  )
}

// ───────── signed in ─────────
const when = (t: number) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet')

function SignedIn({ acct }: { acct: Account }) {
  const [sp, setSp] = useSearchParams()
  const [shares, setShares] = useState<Shares | null>(null)
  const [err, setErr] = useState('')
  const adminView = isAdminView(acct) // the admin tools; the other side is the admin's own data and coaching
  const reload = useCallback(async () => {
    try { setShares(await getShares(acct)); setErr('') } catch (e) { setErr((e as Error).message) }
  }, [acct])
  useEffect(() => { if (!adminView) void reload() }, [reload, adminView])
  const isCoach = !!shares?.clients.length
  const tabs: { v: Tab; label: string }[] = adminView
    ? [{ v: 'home', label: 'Home' }, { v: 'users', label: 'Users' }, { v: 'password', label: 'Password' }]
    : [{ v: 'home', label: 'Home' }, { v: 'about', label: 'About me' }, { v: 'coach', label: 'My coach' },
       { v: 'clients', label: `Clients${shares?.clients.length ? ` (${shares.clients.length})` : ''}` }, { v: 'log', label: 'Log' }, { v: 'password', label: 'Password' }]
  const want = sp.get('tab') as Tab | null
  const tab: Tab = want && tabs.some((t) => t.v === want) ? want : 'home'
  return (
    <>
      <Card className="flex items-center gap-3">
        <div className="h-12 w-12 shrink-0 rounded-full bg-lime-400 text-black text-xl font-semibold flex items-center justify-center" aria-hidden>{acct.username.slice(0, 1).toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold truncate">{acct.username} <span className={`ml-1 align-middle rounded-full px-2 py-0.5 text-[10px] font-medium ${acct.isAdmin ? 'bg-lime-400/15 text-lime-400' : isCoach ? 'bg-sky-400/15 text-sky-300' : 'bg-zinc-800 text-zinc-400'}`}>{acct.isAdmin ? 'Admin' : isCoach ? 'Coach' : 'Client'}</span></p>
          <p className="text-xs text-zinc-500 truncate">{acct.server || 'this address'}</p>
        </div>
        <Btn variant="ghost" className="h-9 !px-3 text-xs" onClick={async () => { if (confirm('Sign out? Your data stays on this device, for you only: nobody else who signs in here will receive it.')) await signOutSafely() }}>Sign out</Btn>
      </Card>
      {acct.isAdmin && <Chips<'admin' | 'client'> value={adminView ? 'admin' : 'client'} onChange={(v) => { setView(v); setSp({}) }} options={[{ v: 'admin', label: 'Admin tools' }, { v: 'client', label: 'My own data' }]} />}
      <Chips<Tab> value={tab} onChange={(v) => setSp({ tab: v })} options={tabs} />
      {err && <p className="text-xs text-red-400">{err}</p>}
      {tab === 'home' && <Home shares={shares} adminView={adminView} />}
      {tab === 'about' && <AboutMe />}
      {tab === 'coach' && <ShareTab shares={shares} reload={reload} />}
      {tab === 'clients' && <Clients shares={shares} reload={reload} />}
      {tab === 'log' && <LogTab shares={shares} />}
      {tab === 'users' && adminView && <Users acct={acct} />}
      {tab === 'password' && <Card className="space-y-2"><h3 className="font-semibold">Change password</h3><p className="text-xs text-zinc-500">Your other devices are signed out when you change it. This one stays signed in.</p><PasswordForm /></Card>}
    </>
  )
}

function Home({ shares, adminView }: { shares: Shares | null; adminView: boolean }) {
  const sync = useSyncStatus()
  const coached = useCoached()
  const filled = useLiveQuery(async () => !!(await db.profile.get(1))?.intake?.at, [])
  return (
    <div className="space-y-3">
      {adminView && <Card className="space-y-1"><h3 className="font-semibold">Admin</h3><p className="text-xs text-zinc-500">You are signed in as an admin. Users lists everyone and adds new people. About me, My coach, Clients and Log are for your own data: switch to My own data above to use them.</p></Card>}
      {!adminView && filled === false && (
        <Link to="/account?tab=about" className="block rounded-[1.375rem] border border-lime-400/40 bg-lime-400/10 p-4">
          <p className="font-semibold text-lime-400 text-sm">Fill in About me</p>
          <p className="text-xs text-zinc-400">Your height, birth date, food, training and health notes. It takes two minutes and your coach needs it.</p>
        </Link>
      )}
      <Card className="space-y-2">
        <h3 className="font-semibold">Sync</h3>
        <p className="text-xs text-zinc-500">Your data is kept on this device and synced to your server. If the same entry was changed on two devices, the later edit wins. Progress photos are sent too, one file each.</p>
        <Btn className="w-full" disabled={sync.running} onClick={() => void syncNow()}>{sync.running ? 'Syncing…' : 'Sync now'}</Btn>
        <p className={`text-xs ${sync.error ? 'text-red-400' : 'text-zinc-500'}`}>{sync.error || `Last synced: ${when(sync.last || lastSynced())}${sync.last && !sync.running ? ` · sent ${sync.pushed}, received ${sync.pulled}` : ''}`}</p>
      </Card>
      {!adminView && <Card className="space-y-1.5">
        <h3 className="font-semibold">Coaching</h3>
        {shares === null && <p className="text-xs text-zinc-500">Loading…</p>}
        {shares && !shares.sharedWith.length && !shares.clients.length && <p className="text-xs text-zinc-500">You are not sharing with anyone and nobody shares with you. To get a coach, open My coach and enter their username.</p>}
        {shares?.sharedWith.map((c) => <p key={c.name} className="text-sm">Coach: <b>{c.name}</b> <span className="text-xs text-zinc-500">· {c.level === 'manage' ? 'sets your goal and targets' : 'view only'}</span></p>)}
        {coached.length > 0 && <p className="text-xs text-zinc-400">Your goal and targets are set by {coached.join(', ')}. See what changed under Log.</p>}
        {shares && shares.clients.length > 0 && <p className="text-sm">You coach <b>{shares.clients.length}</b> {shares.clients.length === 1 ? 'person' : 'people'}. <Link to="/account?tab=clients" className="text-lime-400 text-xs">Open Clients</Link></p>}
      </Card>}
      <p className="text-[11px] text-zinc-600 px-1">Backups, restore and the “How every number is calculated” page are under Progress → Data.</p>
    </div>
  )
}

/** Who came by, counted without addresses: a random id per device, the time zone, phone or computer, and the ?src= tag on the link. */
function Visits({ acct }: { acct: Account }) {
  const [s, setS] = useState<VisitStats | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { visitStats(acct).then(setS).catch((e) => setErr((e as Error).message)) }, [acct])
  const list = (rows: [string, number][], none: string) => rows.length ? rows.map(([k, n]) => `${k || none} ${n}`).join(' · ') : 'none yet'
  return (
    <Card className="space-y-2">
      <h3 className="font-semibold">Visitors, last {s?.days ?? 30} days</h3>
      {err && <p className="text-xs text-red-400">{err}</p>}
      {!s && !err && <p className="text-xs text-zinc-500">Loading…</p>}
      {s && (
        <div className="space-y-1.5 text-xs text-zinc-300">
          <p><b className="text-lg text-lime-400">{s.totals.visit}</b> people opened the app ({s.totals.visitorsEver} ever) · {s.totals.guest} tried it without an account · {s.totals.contact} tapped the Instagram request · {s.totals.installed} on the home screen · {s.totals.instagramBrowser} inside Instagram's browser</p>
          <p><span className="text-zinc-500">Where (time zone):</span> {list(s.byTimezone, 'unknown')}</p>
          <p><span className="text-zinc-500">Device:</span> {list(s.byDevice, 'unknown')}</p>
          <p><span className="text-zinc-500">From link tag (?src=):</span> {list(s.bySource, 'no tag')}</p>
          <p><span className="text-zinc-500">Language:</span> {list(s.byLanguage, 'unknown')}</p>
          <p><span className="text-zinc-500">Per day:</span> {s.perDay.length ? s.perDay.slice(-7).map(([d, n]) => `${d.slice(5)} ${n}`).join(' · ') : 'none yet'}</p>
        </div>
      )}
      <p className="text-[11px] text-zinc-600">Counts are by a random id kept on each device, so one person on two devices counts twice, and clearing browser data counts as someone new. No address, name or logged data is stored.</p>
    </Card>
  )
}

function Users({ acct }: { acct: Account }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [err, setErr] = useState('')
  const [name, setName] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<AddedUser | null>(null)
  const [mail, setMail] = useState(false) // is email set up on the server?
  const [sendMail, setSendMail] = useState(true)
  const [formErr, setFormErr] = useState('')
  const load = useCallback(async () => { try { const r = await adminUsers(acct); setUsers(r.users); setMail(r.mail); setErr('') } catch (e) { setErr((e as Error).message) } }, [acct])
  useEffect(() => { void load() }, [load])
  const ago = (s: number | null) => { // "5 min ago", "3 days ago": how long since their app last talked to the server
    if (!s) return 'never'
    const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60))
    return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`
  }
  const day = (s: number | null) => (s ? new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never')
  const clean = name.trim().toLowerCase()
  const validName = clean.length <= 64 && (/^[a-z0-9._-]+$/.test(clean) || /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(clean)) // a plain name, or an email address
  const nameBad = clean && !validName ? 'Username: an email address, or 1 to 64 letters, digits, dot, dash or underscore.' : users?.some((u) => u.username === clean) ? `${clean} already exists.` : ''
  const emailing = mail && sendMail && validName && clean.includes('@') // the login is emailed, and the password may be left empty
  const pwBad = pw && pw.length < 8 ? 'Use at least 8 characters.' : ''
  async function add() {
    setBusy(true); setFormErr(''); setDone(null)
    try { setDone(await adminAddUser(acct, clean, pw, emailing)); setName(''); setPw(''); await load() } catch (e) { setFormErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <Visits acct={acct} />
      <Card className="space-y-2">
        <h3 className="font-semibold">Add a user</h3>
        <p className="text-xs text-zinc-500">Give them the username and this temporary password. When they first sign in they are asked to choose their own. This works even though self sign-up is closed.</p>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (clean && (pw || emailing) && !nameBad && !pwBad && !busy) void add() }}>
          <input className={inputCls} placeholder="Username or email" aria-label="New username" autoCapitalize="none" autoCorrect="off" value={name} onChange={(e) => { setName(e.target.value); setDone(null) }} />
          <input className={inputCls} placeholder={emailing ? 'Temporary password (empty: make one)' : 'Temporary password (8+ characters)'} aria-label="Temporary password" autoCapitalize="none" autoCorrect="off" value={pw} onChange={(e) => { setPw(e.target.value); setDone(null) }} />
          {mail && validName && clean.includes('@') && <label className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} />Email them their login</label>}
          {(nameBad || pwBad) && <p className="text-xs text-amber-300">{nameBad || pwBad}</p>}
          {formErr && <p className="text-xs text-red-400" role="alert">{formErr}</p>}
          {done && (done.emailed
            ? <p className="text-xs text-lime-400" role="status">Created {done.username} and emailed them the login. They choose their own password at first sign-in.</p>
            : <p className="text-xs text-lime-400" role="status">Created {done.username}.{done.emailError ? <span className="text-amber-300"> The email could not be sent ({done.emailError}).</span> : ''} Send them the username{done.password ? <> and this temporary password: <b className="select-all">{done.password}</b></> : ' and the temporary password'}; the app asks them to choose their own at first sign-in.</p>)}
          <Btn type="submit" className="w-full" disabled={busy || !clean || (!pw && !emailing) || !!nameBad || !!pwBad}>{busy ? 'Please wait…' : 'Create user'}</Btn>
        </form>
      </Card>
      <Card className="space-y-2">
        <div className="flex justify-between items-center"><h3 className="font-semibold">Users{users ? ` (${users.length})` : ''}</h3><button className="text-xs text-lime-400 h-8" onClick={load}>Refresh</button></div>
        {err && <p className="text-xs text-red-400">{err}</p>}
        {!users && !err && <p className="text-xs text-zinc-500">Loading…</p>}
        {users && (
          <div className="rounded-xl border border-zinc-800 divide-y divide-zinc-800 text-sm">
            {users.map((u) => (
              <div key={u.username} className="px-3 py-2 flex justify-between gap-3">
                <span>{u.username}{u.isAdmin ? <span className="text-xs text-lime-400"> admin</span> : ''}{u.isCoach ? <span className="text-xs text-sky-300"> coach</span> : ''}{u.mustChange ? <span className="text-xs text-amber-300"> temp password</span> : ''}</span>
                <span className="text-xs text-zinc-500 text-right">joined {day(u.createdAt)} · signed in {day(u.lastLogin)} · last seen {ago(u.lastSeen)} · last logged {ago(u.lastLogged)} · {u.sessions} signed in</span>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-zinc-600">“temp password” means they have not chosen their own yet. Resetting a password, removing a user and making an admin or a coach are still done with the server commands on the Pi (passwd, deluser, makeadmin, makecoach). A password reset on the Pi does not ask the person to choose a new one.</p>
      </Card>
    </div>
  )
}
