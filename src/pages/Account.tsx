import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { adminUsers, getShares, leaveGuest, signOut, type Account, type AdminUser, type Shares } from '../lib/account'
import { db } from '../lib/db'
import { useAuth, useCoached } from '../lib/hooks'
import { lastSynced, syncNow, useSyncStatus } from '../lib/sync'
import { Btn, Card, Chips } from '../lib/ui'
import AboutMe from './AboutMe'
import { Clients, LogTab, ShareTab } from './Coach'

type Tab = 'home' | 'about' | 'coach' | 'clients' | 'log' | 'users'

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
      <p className="text-xs text-zinc-500">Everything works and is saved on this device only. An account on your server adds sync between devices, a coach, and a copy of your data on the server. What you have logged here is kept when you sign in.</p>
      <Btn className="w-full" onClick={leaveGuest}>Sign in or create an account</Btn>
    </Card>
  )
}

// ───────── signed in ─────────
const when = (t: number) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet')

function SignedIn({ acct }: { acct: Account }) {
  const [sp, setSp] = useSearchParams()
  const [shares, setShares] = useState<Shares | null>(null)
  const [err, setErr] = useState('')
  const reload = useCallback(async () => {
    try { setShares(await getShares(acct)); setErr('') } catch (e) { setErr((e as Error).message) }
  }, [acct])
  useEffect(() => { void reload() }, [reload])
  const isCoach = !!shares?.clients.length
  const tabs: { v: Tab; label: string }[] = [
    { v: 'home', label: 'Home' }, { v: 'about', label: 'About me' }, { v: 'coach', label: 'My coach' },
    { v: 'clients', label: `Clients${shares?.clients.length ? ` (${shares.clients.length})` : ''}` }, { v: 'log', label: 'Log' },
    ...(acct.isAdmin ? [{ v: 'users' as Tab, label: 'Users' }] : []),
  ]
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
        <Btn variant="ghost" className="h-9 !px-3 text-xs" onClick={async () => { if (confirm('Sign out? Your data stays on this device.')) await signOut() }}>Sign out</Btn>
      </Card>
      <Chips<Tab> value={tab} onChange={(v) => setSp({ tab: v })} options={tabs} />
      {err && <p className="text-xs text-red-400">{err}</p>}
      {tab === 'home' && <Home shares={shares} />}
      {tab === 'about' && <AboutMe />}
      {tab === 'coach' && <ShareTab shares={shares} reload={reload} />}
      {tab === 'clients' && <Clients shares={shares} reload={reload} />}
      {tab === 'log' && <LogTab shares={shares} />}
      {tab === 'users' && acct.isAdmin && <Users acct={acct} />}
    </>
  )
}

function Home({ shares }: { shares: Shares | null }) {
  const sync = useSyncStatus()
  const coached = useCoached()
  const filled = useLiveQuery(async () => !!(await db.profile.get(1))?.intake?.at, [])
  return (
    <div className="space-y-3">
      {filled === false && (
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
      <Card className="space-y-1.5">
        <h3 className="font-semibold">Coaching</h3>
        {shares === null && <p className="text-xs text-zinc-500">Loading…</p>}
        {shares && !shares.sharedWith.length && !shares.clients.length && <p className="text-xs text-zinc-500">You are not sharing with anyone and nobody shares with you. To get a coach, open My coach and enter their username.</p>}
        {shares?.sharedWith.map((c) => <p key={c.name} className="text-sm">Coach: <b>{c.name}</b> <span className="text-xs text-zinc-500">· {c.level === 'manage' ? 'sets your goal and targets' : 'view only'}</span></p>)}
        {coached.length > 0 && <p className="text-xs text-zinc-400">Your goal and targets are set by {coached.join(', ')}. See what changed under Log.</p>}
        {shares && shares.clients.length > 0 && <p className="text-sm">You coach <b>{shares.clients.length}</b> {shares.clients.length === 1 ? 'person' : 'people'}. <Link to="/account?tab=clients" className="text-lime-400 text-xs">Open Clients</Link></p>}
      </Card>
      <p className="text-[11px] text-zinc-600 px-1">Backups, restore and the “How every number is calculated” page are under Progress → Data.</p>
    </div>
  )
}

function Users({ acct }: { acct: Account }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => { try { setUsers(await adminUsers(acct)); setErr('') } catch (e) { setErr((e as Error).message) } }, [acct])
  useEffect(() => { void load() }, [load])
  const day = (s: number | null) => (s ? new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never')
  return (
    <Card className="space-y-2">
      <div className="flex justify-between items-center"><h3 className="font-semibold">Users{users ? ` (${users.length})` : ''}</h3><button className="text-xs text-lime-400 h-8" onClick={load}>Refresh</button></div>
      {err && <p className="text-xs text-red-400">{err}</p>}
      {!users && !err && <p className="text-xs text-zinc-500">Loading…</p>}
      {users && (
        <div className="rounded-xl border border-zinc-800 divide-y divide-zinc-800 text-sm">
          {users.map((u) => (
            <div key={u.username} className="px-3 py-2 flex justify-between gap-3">
              <span>{u.username}{u.isAdmin ? <span className="text-xs text-lime-400"> admin</span> : ''}</span>
              <span className="text-xs text-zinc-500 text-right">joined {day(u.createdAt)} · last in {day(u.lastLogin)} · {u.sessions} signed in</span>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-zinc-600">To add a client, reset a password or remove a user, use the server commands on the Pi (adduser, passwd, deluser).</p>
    </Card>
  )
}
