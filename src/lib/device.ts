// Whose data is on this device. Sync only ever sends it to that account (see sync.ts); when someone else signs in, the device is cleared first.
import { claimDevice, deviceOwner, hasSignedInBefore, ownsDevice, type Account } from './account'
import { SYNC_TABLES, dataTables, db } from './db'

/** True when the device holds anything the person made (the plan and settings every device starts with do not count). */
async function hasUserData(): Promise<boolean> {
  for (const name of SYNC_TABLES) {
    if (name === 'settings') continue
    const rows = (await db.table(name).toArray()) as { uid?: string }[]
    if (rows.some((r) => !String(r.uid ?? '').startsWith('seed:'))) return true
  }
  return false
}

export type Takeover = { from: string; unsent: number; hasData: boolean }
/**
 * Null when this device is free for this account (it is theirs, or nobody's). Otherwise whose data it holds.
 * With no owner on record the device is free only if it holds nothing, or this is the first account ever signed in on it (guest data goes to that first account).
 * Data with no owner and an account that has signed in here before (the person signed out, and the record of who they were is gone) is not handed to anyone.
 */
export async function takeover(a: Account): Promise<Takeover | null> {
  const o = deviceOwner()
  if (o) return ownsDevice(o, a) ? null : { from: o.user, unsent: o.unsent, hasData: await hasUserData() }
  if (!hasSignedInBefore()) return null
  return (await hasUserData()) ? { from: 'an earlier account', unsent: 0, hasData: true } : null
}

/** Remove everything the previous owner left on this device (their copy on the server is untouched), then make this account the owner. */
export async function handOver(a: Account) {
  await db.transaction('rw', [...dataTables(), db.syncTombstones], async (tx) => {
    ;(tx as unknown as { remote: boolean }).remote = true // clearing is not an edit: nothing is recorded as deleted
    for (const t of dataTables()) await t.clear()
    await db.syncTombstones.clear()
  })
  claimDevice(a.username, 0, a)
}
