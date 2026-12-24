import { clean, getAccount } from './account'

// An anonymous visit counter. It sends a random id kept on this device, the time zone, the language, phone or computer, and where the link came from.
// It never sends an address, a name or anything logged in the app, and it is skipped for anyone signed in.
const VID = 'tracker-vid', SRC = 'tracker-src', SEEN = 'tracker-hit-day'
export type HitEvent = 'visit' | 'guest' | 'contact'

export const inInstagram = () => /Instagram/i.test(navigator.userAgent)

/** A link like https://…/?src=ig_story is remembered, so the numbers say which post brought people. */
export function captureSource() {
  const q = new URLSearchParams(location.search).get('src')
  if (q && !localStorage.getItem(SRC)) localStorage.setItem(SRC, q.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24))
}

function visitorId() {
  let v = localStorage.getItem(VID)
  if (!v) { v = crypto.randomUUID(); localStorage.setItem(VID, v) }
  return v
}

export function track(event: HitEvent) {
  try {
    if (getAccount()) return
    const today = new Date().toISOString().slice(0, 10)
    if (event === 'visit') { if (localStorage.getItem(SEEN) === today) return; localStorage.setItem(SEEN, today) }
    const body = {
      vid: visitorId(), event, src: localStorage.getItem(SRC) ?? '',
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '', lang: navigator.language ?? '',
      device: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
      standalone: matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true,
      ig: inInstagram(),
    }
    void fetch(`${clean(localStorage.getItem('tracker-server') ?? '')}/api/hit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {})
  } catch { /* counting must never get in the way */ }
}
