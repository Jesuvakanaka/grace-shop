// ZP-1120 (MM-15-AC3): stale edits are refused, never saved over newer work. Server only.
//
// Every record the owner edits has a `revision` that a database trigger raises by 1 on each update, whoever writes it
// (a screen, the publisher, the sender or a script). A screen sends back the revision it loaded. If the record has
// moved on since, the change is refused with 409 and the owner reloads: nothing they did not see is overwritten.
import { WebsiteError } from '@/lib/website/http'
import type { Db } from './audit'

export const STALE_MESSAGE =
  'This was changed on another screen or device after you opened it. Reload to see the latest version, then make your change again.'
export const MISSING_REVISION_MESSAGE = 'This screen is out of date. Reload the page, then make your change again.'

export const staleError = (current: number) => new WebsiteError(409, STALE_MESSAGE, { stale: true, revision: current })

/**
 * Reads and removes `revision` from a request body, so the field lists of the edit functions stay as they are.
 * Returns undefined when it is absent (scripts and system writers); throws 400 when it is not a positive whole number.
 */
export function takeRevision(o: Record<string, unknown>): number | undefined {
  if (!('revision' in o)) return undefined
  const v = o.revision
  delete o.revision
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new WebsiteError(400, 'revision must be a whole number of 1 or more.', { field: 'revision' })
  return v
}

/** A screen's edit must say which revision it was made from. Routes call this; scripts call the functions directly. */
export function requireRevision(body: unknown): void {
  if (typeof body === 'object' && body !== null && !Array.isArray(body) && !('revision' in body)) {
    throw new WebsiteError(400, MISSING_REVISION_MESSAGE, { field: 'revision' })
  }
}

/** Refuses when the screen's revision is not the record's current one. */
export function assertFresh(current: number, given: number | undefined): void {
  if (given !== undefined && given !== current) throw staleError(current)
}

const TABLES = {
  post: (db: Db, id: number) => db.marketingPost.findUnique({ where: { id }, select: { revision: true } }),
  broadcast: (db: Db, id: number) => db.marketingBroadcast.findUnique({ where: { id }, select: { revision: true } }),
  ad: (db: Db, id: number) => db.marketingAd.findUnique({ where: { id }, select: { revision: true } }),
} as const

/**
 * For an action button (submit, approve, schedule, send...): when the screen sent a revision, the record must still be
 * at it, so nobody approves words or an audience they have not seen. A missing record is left to the action's own 404.
 */
export async function assertActionFresh(db: Db, kind: keyof typeof TABLES, id: number, body: Record<string, unknown>): Promise<void> {
  const given = takeRevision(body)
  if (given === undefined) return
  const row = await TABLES[kind](db, id)
  if (row) assertFresh(row.revision, given)
}
