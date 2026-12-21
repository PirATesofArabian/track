import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { changePassword, getAccount, isAdminView, signOut } from '../lib/account'
import { syncNow } from '../lib/sync'
import { Btn, Card, inputCls } from '../lib/ui'

export const MIN_PASSWORD = 8
/** Why a new password is refused, or null. */
export function passwordError(current: string, next: string, again: string): string | null {
  if (!current) return 'Enter your current password.'
  if (next.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`
  if (next === current) return 'Choose a different password from the one you have now.'
  if (next !== again) return 'The two new passwords differ.'
  return null
}

/** Change your own password. `forced`: the account was made by an admin with a temporary password, so the rest of the app waits until this is done. */
export function PasswordForm({ forced = false }: { forced?: boolean }) {
  const nav = useNavigate()
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState(false)
  const bad = passwordError(cur, next, again)
  async function go() {
    const a = getAccount()
    if (!a || bad) return
    setBusy(true); setErr('')
    try {
      await changePassword(a, cur, next)
      setCur(''); setNext(''); setAgain(''); setDone(true)
      if (forced) { nav(isAdminView(a) ? '/account?tab=users' : '/account?tab=about', { replace: true }); void syncNow() }
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const type = show ? 'text' : 'password'
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void go() }}>
      <input className={inputCls} type={type} placeholder={forced ? 'Temporary password you were given' : 'Current password'} aria-label="Current password" autoComplete="current-password" value={cur} onChange={(e) => { setCur(e.target.value); setDone(false) }} />
      <input className={inputCls} type={type} placeholder={`New password (${MIN_PASSWORD}+ characters)`} aria-label="New password" autoComplete="new-password" value={next} onChange={(e) => { setNext(e.target.value); setDone(false) }} />
      <input className={inputCls} type={type} placeholder="New password again" aria-label="New password again" autoComplete="new-password" value={again} onChange={(e) => { setAgain(e.target.value); setDone(false) }} />
      <button type="button" className="text-xs text-zinc-500 h-8" onClick={() => setShow(!show)}>{show ? 'Hide passwords' : 'Show passwords'}</button>
      {(cur || next || again) && bad && <p className="text-xs text-amber-300">{bad}</p>}
      {err && <p className="text-xs text-red-400" role="alert">{err}</p>}
      {done && !forced && <p className="text-xs text-lime-400">Password changed. Your other devices are signed out.</p>}
      <Btn type="submit" className="w-full" disabled={busy || !!bad}>{busy ? 'Please wait…' : forced ? 'Save and continue' : 'Change password'}</Btn>
    </form>
  )
}

/** Shown instead of the whole app until a person with a temporary password has chosen their own. */
export default function ChoosePassword() {
  const a = getAccount()
  return (
    <div className="mx-auto max-w-md min-h-screen px-5 py-8 flex flex-col justify-center gap-5 pt-[max(2rem,env(safe-area-inset-top))]">
      <div className="text-center space-y-1">
        <div className="mx-auto h-16 w-16 rounded-3xl bg-lime-400 text-black text-3xl flex items-center justify-center">🔑</div>
        <h1 className="text-2xl font-semibold pt-2">Choose your password</h1>
        <p className="text-sm text-zinc-500">Hi {a?.username}. {isAdminView(a) ? 'Your' : 'The admin gave you a temporary password. Your'} password must be one only you know. You do this once.</p>
      </div>
      <Card className="space-y-3 !p-5"><PasswordForm forced /></Card>
      <button className="text-xs text-zinc-500 h-9" onClick={() => void signOut()}>Sign out instead</button>
    </div>
  )
}
