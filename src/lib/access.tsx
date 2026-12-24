import { useState } from 'react'
import { track } from './visits'

export const IG_USER = 'bsyashwanth_'
export const ACCESS_MESSAGE = 'Hi! Can you please give me access to the Gym & Food Tracker app?'

/** Accounts are given out by hand. This sends the person to a direct message with the owner, with the request copied ready to paste. */
export function AccessHelp({ lead = 'Accounts are given out personally.' }: { lead?: string }) {
  const [copied, setCopied] = useState(false)
  function click() {
    track('contact')
    const p = navigator.clipboard?.writeText(ACCESS_MESSAGE) // not available on every address; the message is shown below anyway
    if (p) p.then(() => setCopied(true)).catch(() => {})
  }
  return (
    <div className="rounded-xl bg-zinc-800/60 p-3 space-y-2 text-xs text-zinc-300" role="group" aria-label="Ask for access">
      <p>{lead} Message <b>@{IG_USER}</b> on Instagram and ask for access:</p>
      <p className="italic text-zinc-400">“{ACCESS_MESSAGE}”</p>
      <a href={`https://ig.me/m/${IG_USER}?text=${encodeURIComponent(ACCESS_MESSAGE)}`} target="_blank" rel="noopener noreferrer" onClick={click} className="flex h-11 items-center justify-center rounded-[.875rem] bg-lime-400 text-black font-semibold text-sm active:bg-lime-300">Message @{IG_USER} on Instagram</a>
      {copied && <p className="text-lime-400">The message is copied. Paste it in the chat.</p>}
    </div>
  )
}
