import { useEffect, useState } from 'react'
import { AccessHelp } from './access'

const SHOWN = 'tracker-nudge-shown'

/** A friendly nudge for someone using the app without an account, shown at most once per visit, and never blocking.
 *  - On a phone: when they press Back on the first page, which would leave the app. One extra history entry sits under the first page (made on the first tap, because browsers skip entries made without one); Back onto the real first page shows the nudge and puts the entry back; a second Back leaves.
 *  - On a computer: when the mouse leaves through the top of the window. */
export default function GuestNudge() {
  const [open, setOpen] = useState(false)
  const [help, setHelp] = useState(false)
  useEffect(() => {
    const show = () => { if (sessionStorage.getItem(SHOWN)) return false; sessionStorage.setItem(SHOWN, '1'); setOpen(true); return true }
    const out = (e: MouseEvent) => { if (e.clientY <= 0 && !e.relatedTarget) show() }
    const hold = () => history.pushState({ ...(history.state ?? {}), nudge: true }, '')
    let armed = false, held = false // held: the extra entry is in place
    const arm = () => { // the first tap
      if (armed) return
      armed = true
      document.removeEventListener('pointerdown', arm, true)
      if (!history.state?.nudge && (history.state?.idx ?? 0) === 0) { hold(); held = true }
    }
    const back = () => { // landed on the real first page, so the next Back would leave
      const st = history.state
      if (!held || st?.nudge || (st?.idx ?? 0) !== 0) return
      if (show()) hold()
      else history.back() // already asked once: let them go
    }
    if ((navigator as unknown as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive) arm() // they have already tapped (the button that brought them here)
    else document.addEventListener('pointerdown', arm, true)
    document.addEventListener('mouseleave', out)
    window.addEventListener('popstate', back)
    return () => { document.removeEventListener('pointerdown', arm, true); document.removeEventListener('mouseleave', out); window.removeEventListener('popstate', back) }
  }, [])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Before you go">
      <div className="w-full max-w-sm rounded-[1.375rem] bg-zinc-900 border border-zinc-800 p-5 space-y-3 text-center">
        <div className="text-5xl animate-bounce" aria-hidden>🥺</div>
        <h2 className="text-lg font-semibold">Leaving already?</h2>
        <p className="text-sm text-zinc-300">Your logs live only in this browser. Close it, clear it, or change phone, and your reps and meals go with it. 🏋️💨</p>
        {help && <div className="text-left"><AccessHelp lead="Want to keep them?" /></div>}
        {!help && <button className="h-11 w-full rounded-[.875rem] bg-lime-400 text-black font-semibold text-sm active:bg-lime-300" onClick={() => setHelp(true)}>Keep my data, get access</button>}
        <button className="h-11 w-full rounded-[.875rem] bg-zinc-800 text-zinc-100 text-sm active:bg-zinc-700" onClick={() => setOpen(false)}>Stay and lift 💪</button>
      </div>
    </div>
  )
}
