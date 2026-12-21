// Optional account on your own Pi server (server/server.py). The app works fully without it; sync (sync.ts) uses this session.
const KEY = 'tracker-account'
const SYNC_KEY = 'tracker-sync' // sync.ts keeps its cursor here; a new sign-in must start from zero so it re-reads and re-sends everything

export type Account = { server: string; token: string; username: string; expiresAt: number; isAdmin?: boolean; mustChange?: boolean; view?: 'client' | 'admin' }

export const getAccount = (): Account | null => {
  try {
    const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Account | null
    return a && a.expiresAt * 1000 > Date.now() ? a : null
  } catch { return null }
}
const GUEST_KEY = 'tracker-guest' // "try without an account": the welcome screen is skipped
const ENDED_KEY = 'tracker-ended' // the session ended by itself: the welcome screen says so once
export const announceAuth = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('auth-change')) } // no window in the node check scripts
export const isGuest = () => localStorage.getItem(GUEST_KEY) === '1'
/** Remember the choice without announcing it: the welcome page announces once it has moved to the landing page. */
export const rememberGuest = () => localStorage.setItem(GUEST_KEY, '1')
/** Leave guest mode: the welcome page shows again. */
export const leaveGuest = () => { localStorage.removeItem(GUEST_KEY); announceAuth() }
export const sessionEnded = () => localStorage.getItem(ENDED_KEY) === '1'
/** The session is no longer valid (expired, or the server forgot it). */
export const forgetAccount = () => { localStorage.removeItem(KEY); localStorage.setItem(ENDED_KEY, '1'); announceAuth() }

/** '192.168.1.13:8787' becomes 'http://192.168.1.13:8787'; an empty address means the one this app was loaded from. */
const clean = (s: string) => { const v = s.trim().replace(/\/+$/, ''); return v && !/^https?:\/\//i.test(v) ? `http://${v}` : v }

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function call(server: string, path: string, init?: RequestInit) {
  let r: Response
  try { r = await fetch(`${clean(server)}${path}`, init) } catch { throw new ApiError('Cannot reach the server. Check the address and that you are on the same network or Tailscale.', 0) }
  const body = await r.json().catch(() => ({}))
  if (!r.ok) {
    if (r.status === 403 && (body as { mustChange?: boolean }).mustChange) markMustChange() // an older session of a person who has to choose a password
    throw new ApiError((body as { error?: string }).error ?? `Server error ${r.status}`, r.status)
  }
  return body as Record<string, unknown>
}
function markMustChange() {
  const a = getAccount()
  if (a && !a.mustChange) { localStorage.setItem(KEY, JSON.stringify({ ...a, mustChange: true })); announceAuth() }
}

/** An authenticated JSON POST to the account's server. */
export const apiPost = (a: Account, path: string, body: object) =>
  call(a.server, path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` }, body: JSON.stringify(body) })

/** Send a photo's JPEG; the server keeps it under this name (the photo's uid). Sending one it already has is fine. */
export const uploadPhoto = (a: Account, name: string, blob: Blob) =>
  call(a.server, `/api/photo/${name}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${a.token}` }, body: blob })

/** A photo's JPEG from the server, or null if it has none by that name. */
export async function downloadPhoto(a: Account, name: string): Promise<Blob | null> {
  let r: Response
  try { r = await fetch(`${clean(a.server)}/api/photo/${name}`, { headers: { Authorization: `Bearer ${a.token}` } }) } catch { throw new ApiError('Cannot reach the server. Check the address and that you are on the same network or Tailscale.', 0) }
  if (r.status === 404) return null
  if (!r.ok) throw new ApiError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Server error ${r.status}`, r.status)
  return await r.blob()
}

const post = (server: string, path: string, body: object) => call(server, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, device: navigator.platform || 'browser' }) })

/** mode 'register' creates the account (the server says so if the name is taken). */
export async function authenticate(mode: 'login' | 'register', server: string, username: string, password: string, view: 'client' | 'admin' = 'client'): Promise<Account> {
  const d = await post(server, mode === 'login' ? '/api/login' : '/api/register', { username, password })
  const a: Account = { server: clean(server), token: d.token as string, username: d.username as string, expiresAt: d.expiresAt as number, isAdmin: !!d.isAdmin, mustChange: !!d.mustChange, view: d.isAdmin ? view : 'client' }
  localStorage.removeItem(SYNC_KEY)
  localStorage.removeItem(COACHED_KEY)
  localStorage.setItem(KEY, JSON.stringify(a))
  localStorage.removeItem(GUEST_KEY); localStorage.removeItem(ENDED_KEY)
  return a // the caller moves to the right page, then calls announceAuth(): announcing first would show the app at the old address
}

export type AdminUser = { username: string; isAdmin: boolean; mustChange: boolean; createdAt: number; lastLogin: number | null; sessions: number }
export async function adminUsers(a: Account): Promise<AdminUser[]> {
  const d = await call(a.server, '/api/admin/users', { headers: { Authorization: `Bearer ${a.token}` } })
  return d.users as AdminUser[]
}

/** The stored admin and must-change flags are copied at sign-in, so they go stale when the server changes them (makeadmin, forcechange). Re-read them; a failed call (offline, signed out) changes nothing. */
export async function refreshMe(): Promise<void> {
  const a = getAccount()
  if (!a) return
  let d: Record<string, unknown>
  try { d = await call(a.server, '/api/me', { headers: { Authorization: `Bearer ${a.token}` } }) } catch { return }
  const isAdmin = !!d.isAdmin, mustChange = !!d.mustChange
  const now = getAccount()
  if (!now || now.token !== a.token || (!!now.isAdmin === isAdmin && !!now.mustChange === mustChange)) return
  localStorage.setItem(KEY, JSON.stringify({ ...now, isAdmin, mustChange, view: isAdmin ? now.view : 'client' }))
  announceAuth()
}

/** Which side an admin is looking at: the admin tools, or their own data and coaching. An admin who has not chosen (a session from before this existed) gets the admin tools. Everyone else only has their own side. This only picks what is shown; the server decides who is an admin. */
export const isAdminView = (a: Account | null) => !!a?.isAdmin && (a.view ?? 'admin') === 'admin'
export function setView(view: 'client' | 'admin') {
  const a = getAccount()
  if (!a || !a.isAdmin || a.view === view) return
  localStorage.setItem(KEY, JSON.stringify({ ...a, view }))
  announceAuth()
}

/** An admin creates an account with a temporary password; the person must choose their own when they first sign in. Works with sign-up closed. */
export const adminAddUser = (a: Account, username: string, password: string) => apiPost(a, '/api/admin/users', { username, password })

/** Change your own password (needs the current one). Your other devices are signed out. Clears the "choose your own" requirement. */
export async function changePassword(a: Account, current: string, next: string) {
  await apiPost(a, '/api/password', { current, new: next })
  localStorage.setItem(KEY, JSON.stringify({ ...a, mustChange: false }))
  announceAuth()
}

/** Whether people can create their own account on this server. Unknown (offline, old server) counts as open: the server decides when they try. */
export async function signupOpen(server: string): Promise<boolean> {
  try { return (await call(server, '/api/health')).signup !== false } catch { return true }
}

export type Level = 'view' | 'manage'
export type Shares = { sharedWith: { name: string; level: Level }[]; clients: { name: string; level: Level }[] }
const authed = (a: Account) => ({ Authorization: `Bearer ${a.token}` })
export const getShares = async (a: Account) => (await call(a.server, '/api/shares', { headers: authed(a) })) as unknown as Shares
/** The signed-in person lets `coach` read their data (never photos). */
export const shareWith = (a: Account, coach: string, level: Level) => apiPost(a, '/api/share', { coach, level })
export const stopSharing = (a: Account, coach: string) => apiPost(a, '/api/unshare', { coach })
/** A coach drops a client from their list. */
export const dropClient = (a: Account, client: string) => apiPost(a, '/api/unshare', { client })
export type LogEntry = { id: number; at: number; by: string; kind: 'coach' | 'self' | 'revert'; summary: string; note: string; revertOf: number | null; revertedBy: string | null; revertedAt: number | null; canRevert: boolean }
/** Your own log (client = undefined) or a client's, for a coach. */
export const getLog = async (a: Account, client?: string) => (await call(a.server, `/api/changes${client ? `?client=${encodeURIComponent(client)}` : ''}`, { headers: authed(a) })).changes as LogEntry[]
export type CoachValues = Partial<{ kcal: number; p: number; c: number; f: number; waterGoal: number; stepGoal: number; goal: string; goalKg: number; goalDate: string | null }>
export const coachSet = (a: Account, client: string, values: CoachValues, note: string, today: string) => apiPost(a, '/api/coach/set', { client, values, note, today })
export const coachRevert = (a: Account, client: string, id: number, today: string) => apiPost(a, '/api/coach/revert', { client, id, today })

/** Who sets this account's goals and targets (from the last sync). Kept on the device so the lock holds offline; empty means you set your own. */
const COACHED_KEY = 'tracker-coached'
export const coachedBy = (): string[] => { try { const v = JSON.parse(localStorage.getItem(COACHED_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
export function setCoachedBy(names: string[]) {
  if (JSON.stringify(names) === JSON.stringify(coachedBy())) return
  localStorage.setItem(COACHED_KEY, JSON.stringify(names))
  window.dispatchEvent(new Event('coached-change'))
}

export type ClientRecords = { client: string; level: Level; records: { uid: string; tbl: string; data: Record<string, unknown>; updatedAt: number }[] }
export const clientData = async (a: Account, client: string) => (await call(a.server, `/api/coach/data?client=${encodeURIComponent(client)}`, { headers: authed(a) })) as unknown as ClientRecords

export async function signOut() {
  const a = getAccount()
  localStorage.removeItem(KEY)
  localStorage.removeItem(SYNC_KEY)
  localStorage.removeItem(COACHED_KEY)
  localStorage.removeItem(GUEST_KEY); localStorage.removeItem(ENDED_KEY)
  announceAuth()
  if (a) await call(a.server, '/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${a.token}` } }).catch(() => undefined)
}
