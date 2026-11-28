// VYRA Marketing hub (ZP-1200): every state change leaves an audit row. Server only.
// ZP-1120 (MM-15-AC5): a row also keeps the record's revision before and after, the reason, the old and new value of
// each changed field (long text cut, personal fields masked) and, for provider actions, the provider's evidence.
import type { Prisma, PrismaClient } from '@prisma/client'

export type Db = PrismaClient | Prisma.TransactionClient

/** One field's value before and after. */
export interface Change { from: unknown; to: unknown }

/** What a provider said about an action it carried out (an ID, a link, a status), never credentials. */
export interface ProviderEvidence {
  provider: string
  externalId?: string | null
  externalUrl?: string | null
  status?: string | number | null
}

export interface AuditEntry {
  actor: string
  action: string
  entity: string
  entityId?: number | null
  detail?: Prisma.InputJsonValue
  /** The record's revision before and after this change (ZP-1120 revision numbers). */
  revision?: { before: number; after?: number | null }
  /** Why: the owner's words, or the system's reason (for example "the lease expired"). */
  reason?: string | null
  /** Old and new values of the fields that changed. */
  changes?: Record<string, Change>
  provider?: ProviderEvidence
}

const MAX_TEXT = 1000
/** Personal fields: an audit row says that they changed, never what they were or became. */
const PERSONAL = /^(phone|phoneNumber|email|emailAddress|contactName|firstName|lastName|fullName|address|whatsapp|whatsappNumber|recipient)s?$/i

function cut(v: unknown): unknown {
  if (typeof v === 'string') return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)}… (${v.length} characters)` : v
  if (v instanceof Date) return v.toISOString()
  if (Array.isArray(v)) return v.slice(0, 20).map(cut)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 30).map(([k, x]) => [k, cut(x)]))
  return v ?? null
}

/** The changes as stored: long text cut, personal fields masked. Exported for tests. */
export function auditChanges(changes: Record<string, Change>): Record<string, Change> {
  return Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, PERSONAL.test(k) ? { from: '(personal, not kept)', to: '(personal, not kept)' } : { from: cut(c.from), to: cut(c.to) }]))
}

const same = (a: unknown, b: unknown) => JSON.stringify(cut(a)) === JSON.stringify(cut(b))

/** Old and new values of `fields` that differ between `before` and `after`. */
export function changesOf(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]): Record<string, Change> {
  const out: Record<string, Change> = {}
  for (const f of fields) if (f in after && !same(before[f], after[f])) out[f] = { from: before[f] ?? null, to: after[f] ?? null }
  return out
}

/** An owner's optional reason from a request body: read and removed, at most 300 characters. */
export function takeReason(o: Record<string, unknown>): string | null {
  if (!('reason' in o)) return null
  const v = o.reason
  delete o.reason
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string') return null
  return v.trim().slice(0, 300) || null
}

export async function writeAudit(db: Db, e: AuditEntry): Promise<void> {
  const base = e.detail && typeof e.detail === 'object' && !Array.isArray(e.detail) ? (e.detail as Record<string, unknown>) : e.detail === undefined ? {} : { value: e.detail }
  const extra: Record<string, unknown> = {}
  if (e.changes && Object.keys(e.changes).length > 0) extra.changes = auditChanges(e.changes)
  if (e.provider) extra.provider = cut(e.provider)
  const detail = Object.keys(extra).length > 0 ? { ...base, ...extra } : e.detail
  await db.marketingAuditLog.create({
    data: {
      actor: e.actor, action: e.action, entity: e.entity, entityId: e.entityId ?? null, detail: detail as Prisma.InputJsonValue | undefined,
      revisionBefore: e.revision?.before ?? null,
      revisionAfter: e.revision ? (e.revision.after ?? e.revision.before + 1) : null,
      reason: e.reason?.slice(0, 500) ?? null,
    },
  })
}

export async function recentAudit(db: Db, limit = 50, entity?: string) {
  const take = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200)
  return db.marketingAuditLog.findMany({ where: entity ? { entity } : {}, orderBy: { id: 'desc' }, take })
}
