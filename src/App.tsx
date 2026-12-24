import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import WorkoutPage from './pages/Workout'
import FoodPage from './pages/Food'
import ActivityPage from './pages/Activity'
import BodyPage from './pages/Body'
import ProgressPage from './pages/Progress'
import HowPage from './pages/How'
import Ab60Page from './pages/Ab60'
import AccountPage from './pages/Account'
import Welcome from './pages/Welcome'
import ChoosePassword from './pages/Password'
import { useEffect, useState } from 'react'
import { useAuth } from './lib/hooks'
import { refreshMe } from './lib/account'
import { captureSource, track } from './lib/visits'
import { UndoHost } from './lib/undo'
import GuestNudge from './lib/GuestNudge'

const tabs = [
  { to: '/workout', label: 'Lift', icon: '🏋️' },
  { to: '/food', label: 'Food', icon: '🍛' },
  { to: '/activity', label: 'Steps', icon: '👟' },
  { to: '/body', label: 'Body', icon: '📏' },
  { to: '/progress', label: 'Progress', icon: '📈' },
  { to: '/ab60', label: 'AB60', icon: '🐢' },
  { to: '/account', label: 'Account', icon: '👤' },
]

export default function App() {
  const { acct, guest } = useAuth()
  const token = acct?.token
  const [hideNote, setHideNote] = useState(() => sessionStorage.getItem('tracker-guest-note') === '1')
  useEffect(() => { captureSource(); track('visit') }, [])
  useEffect(() => { // an admin made after sign-in, or a forced password change, shows up without signing in again
    if (!token) return
    void refreshMe()
    const f = () => { if (document.visibilityState === 'visible') void refreshMe() }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [token])
  if (!acct && !guest) return <Welcome />
  if (acct?.mustChange) return <ChoosePassword />
  return (
    <div className="mx-auto max-w-md min-h-screen pb-24 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      {!acct && guest && !hideNote && (
        <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-2.5 text-[11px] text-amber-200" role="note">
          <p className="flex-1">Not signed in: what you log is kept only in this browser and can be lost. <NavLink to="/account" className="underline">Get an account</NavLink></p>
          <button className="px-1 text-amber-300" aria-label="Dismiss" onClick={() => { sessionStorage.setItem('tracker-guest-note', '1'); setHideNote(true) }}>✕</button>
        </div>
      )}
      <Routes>
        <Route path="/workout" element={<WorkoutPage />} />
        <Route path="/food" element={<FoodPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/body" element={<BodyPage />} />
        <Route path="/progress" element={<ProgressPage />} />
        <Route path="/ab60" element={<Ab60Page />} />
        <Route path="/how" element={<HowPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/coach" element={<Navigate to="/account?tab=clients" replace />} />
        <Route path="*" element={<Navigate to="/workout" replace />} />
      </Routes>
      <nav className="fixed bottom-0 inset-x-0 z-30 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-md grid grid-cols-7">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `flex flex-col items-center py-2.5 text-[11px] gap-0.5 ${isActive ? 'text-lime-400' : 'text-zinc-500'}`}>
              <span className="text-lg">{t.icon}</span>{t.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <UndoHost />
      {!acct && guest && <GuestNudge />}
    </div>
  )
}
