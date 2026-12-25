import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { announceAuth, authenticate, rememberGuest, sessionEnded, signOut, signupOpen, startSession, visitorCount, type Account } from '../lib/account'
import { handOver, takeover, type Takeover } from '../lib/device'
import { syncNow } from '../lib/sync'
import { Btn, Chips, inputCls } from '../lib/ui'
import { AccessHelp } from '../lib/access'
import { inInstagram, track } from '../lib/visits'

type Role = 'client' | 'admin'

/** The first screen: sign in or create an account as a client, sign in as an admin, or look around without an account. */
export default function Welcome() {
  const navigate = useNavigate()
  const loc = useLocation()
  const pending = useRef(false)
  // The app is shown only after the router has really moved to the landing page. Announcing first would let the app render at the old address, and its catch-all would send everyone to Lift.
  useEffect(() => { if (pending.current) { pending.current = false; announceAuth() } }, [loc.key])
  const nav = (to: string) => { pending.current = true; navigate(to, { replace: true }) }
  const [role, setRole] = useState<Role>('client')
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [server, setServer] = useState(() => localStorage.getItem('tracker-server') ?? '')
  const [showServer, setShowServer] = useState(() => !!localStorage.getItem('tracker-server'))
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [clash, setClash] = useState<{ a: Account; t: Takeover } | null>(null) // another account's data is on this device
  const [ended] = useState(sessionEnded)
  const [open, setOpen] = useState(true) // can people create their own account on this server?
  useEffect(() => { const t = setTimeout(() => void signupOpen(server).then((v) => { setOpen(v); if (!v) setMode('login') }), 300); return () => clearTimeout(t) }, [server])
  const [seen, setSeen] = useState<number | null>(null)
  useEffect(() => { const t = setTimeout(() => void visitorCount(server).then(setSeen), 300); return () => clearTimeout(t) }, [server])
  const m = role === 'admin' ? 'login' : mode // an admin account is made on the Pi, never here

  async function go() {
    setBusy(true); setErr('')
    try {
      const a = await authenticate(m, server, user.trim(), pw, role, false) // not signed in on this device yet
      if (role === 'admin' && !a.isAdmin) { startSession(a); await signOut(); throw new Error(`${a.username} is not an admin. Use the Client tab, or make this account an admin on the server.`) }
      const t = await takeover(a)
      if (t?.hasData) { setClash({ a, t }); return } // never send one person's data to another account: ask first
      if (t) await handOver(a) // the device only held the other account's empty shell
      finish(a)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  function finish(a: Account) {
    startSession(a)
    localStorage.setItem('tracker-server', server.trim())
    nav(role === 'admin' ? '/account?tab=users' : m === 'register' ? '/account?tab=about' : '/workout')
    if (!a.mustChange) void syncNow()
  }
  async function clearAndContinue() {
    if (!clash) return
    setBusy(true); setErr('')
    try { await handOver(clash.a); const a = clash.a; setClash(null); finish(a) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  async function cancelClash() {
    if (!clash) return
    const a = clash.a
    setClash(null); setPw('')
    startSession(a); await signOut() // ends the session the server just opened; the device and its data stay as they were
  }

  return (
    <div className="mx-auto max-w-md min-h-screen px-5 py-8 flex flex-col justify-center gap-5 pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="text-center space-y-1">
        <div className="mx-auto h-16 w-16 rounded-3xl bg-lime-400 text-black text-3xl flex items-center justify-center">🏋️</div>
        <h1 className="text-2xl font-semibold pt-2">Gym &amp; Food Tracker</h1>
        {seen !== null && seen > 0 && <p className="text-xs text-lime-400/80">{seen.toLocaleString()} {seen === 1 ? 'person has' : 'people have'} opened this app</p>}
        <p className="text-sm text-zinc-500">{role === 'admin' ? 'Admin sign in' : m === 'register' ? 'Create your account' : 'Sign in to your account'}</p>
      </div>

      {clash && (() => { const from = clash.t.from, same = from === clash.a.username, unknown = from === 'an earlier account'; return (
        <div className="rounded-[1.375rem] bg-zinc-900 border border-amber-400/40 p-5 space-y-3" role="alertdialog" aria-label="This device holds another account's data">
          <h2 className="font-semibold text-amber-300">{same ? `This device holds data from an earlier account named ${from}` : unknown ? 'This device holds data from an earlier account' : `This device holds ${from}'s data`}</h2>
          <p className="text-sm text-zinc-300">You are signing in as <b>{clash.a.username}</b>. {same ? `That earlier account was deleted or replaced, so what it left here (food, workouts, weights, photos) is not yours.` : unknown ? `Someone signed in here before, and this device no longer remembers who. Their food, workouts, weights and photos are still stored here, and they must not go into ${clash.a.username}'s account.` : `${from}'s food, workouts, weights and photos are still stored here, and they must not go into ${clash.a.username}'s account.`}</p>
          <p className="text-sm text-zinc-300">Continuing removes it from this device. {same || unknown ? 'If it is on the server it stays there, and comes back when that person signs in again.' : `It stays safe on the server under ${from}, and comes back when they sign in again.`}</p>
          {clash.t.unsent > 0 && <p className="text-sm text-red-400">{from} had {clash.t.unsent} change{clash.t.unsent === 1 ? '' : 's'} that never reached the server. Those would be lost. Cancel and sign in as {from} first to send them.</p>}
          {err && <p className="text-xs text-red-400" role="alert">{err}</p>}
          <Btn variant="danger" className="w-full" disabled={busy} onClick={() => void clearAndContinue()}>{busy ? 'Please wait…' : same || unknown ? 'Remove that data from this device and continue' : `Remove ${from}'s data from this device and continue`}</Btn>
          <Btn variant="ghost" className="w-full" disabled={busy} onClick={() => void cancelClash()}>Cancel</Btn>
        </div>
      ) })()}
      <div className={`rounded-[1.375rem] bg-zinc-900 border border-zinc-800 p-5 space-y-4 ${clash ? 'hidden' : ''}`}>
        <div className="grid grid-cols-2 rounded-xl bg-zinc-800 p-1 text-sm" role="tablist">
          {(['client', 'admin'] as Role[]).map((r) => (
            <button key={r} role="tab" aria-selected={role === r} onClick={() => { setRole(r); setErr('') }} className={`h-9 rounded-[.6rem] ${role === r ? 'bg-zinc-950 text-lime-400 font-medium' : 'text-zinc-400'}`}>{r === 'client' ? 'Client' : 'Admin'}</button>
          ))}
        </div>
        {role === 'client' && open && <Chips value={mode} onChange={(v: 'login' | 'register') => { setMode(v); setErr('') }} options={[{ v: 'login', label: 'Sign in' }, { v: 'register', label: 'Create account' }]} />}
        {ended && !err && <p className="text-xs text-amber-300">Your session ended. Sign in again.</p>}
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (user && pw && !busy) void go() }}>
          <input className={inputCls} placeholder="Username or email" aria-label="Username or email" autoCapitalize="none" autoCorrect="off" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} />
          <div className="relative">
            <input className={`${inputCls} pr-16`} type={show ? 'text' : 'password'} placeholder={m === 'register' ? 'Password (8+ characters)' : 'Password'} aria-label="Password" autoComplete={m === 'register' ? 'new-password' : 'current-password'} value={pw} onChange={(e) => setPw(e.target.value)} />
            <button type="button" className="absolute right-1 top-1 h-9 px-3 text-xs text-zinc-400" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          </div>
          {showServer
            ? <input className={inputCls} placeholder="Server, e.g. 192.168.1.13:8787 (empty if this app is served by it)" aria-label="Server address" autoCapitalize="none" value={server} onChange={(e) => setServer(e.target.value)} />
            : <button type="button" className="text-xs text-zinc-500 h-8" onClick={() => setShowServer(true)}>Server address (usually leave empty)</button>}
          {err && <p className="text-xs text-red-400" role="alert">{err}</p>}
          {err && role === 'client' && <AccessHelp lead="No account yet, or locked out? Accounts are given out personally." />}
          <Btn type="submit" className="w-full" disabled={busy || !user || !pw}>{busy ? 'Please wait…' : m === 'register' ? 'Create account' : role === 'admin' ? 'Sign in as admin' : 'Sign in'}</Btn>
        </form>
        {role === 'admin'
          ? <p className="text-[11px] text-zinc-600 text-center">The server decides who is an admin. Admin accounts are made on the Pi: <code>python3 server.py makeadmin NAME</code>.</p>
          : !open ? <p className="text-[11px] text-zinc-500 text-center">New accounts are made by the admin of this server. Ask your coach for a username and a temporary password; you choose your own at first sign-in.</p>
          : m === 'register' && <p className="text-[11px] text-zinc-600 text-center">Next you fill in About me, so your coach knows who you are.</p>}
      </div>

      {inInstagram() && <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-xs text-amber-200" role="note">You opened this inside Instagram. Its built-in browser may not keep what you log and can't add the app to your home screen. Use the menu (⋯) and choose <b>Open in browser</b> first.</p>}
      <div className="space-y-2 text-center">
        <div className="flex items-center gap-3 text-xs text-zinc-600"><span className="h-px flex-1 bg-zinc-800" />or<span className="h-px flex-1 bg-zinc-800" /></div>
        <Btn variant="ghost" className="w-full" onClick={() => { track('guest'); rememberGuest(); nav('/workout') }}>Try the app without an account</Btn>
        <p className="text-[11px] text-amber-300/90">Without an account everything is saved only in this browser. It can be lost if you clear your browser data, change phone, or leave the app unopened for a while. An account keeps a copy on the server.</p>
        <p className="text-[11px] text-zinc-600">You can sign in later from the Account tab, and what you logged is kept and synced.</p>
      </div>
    </div>
  )
}
