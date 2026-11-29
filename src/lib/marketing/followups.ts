// ZP-1128 (MM-12) step 3: follow-up tasks for the owner. A task is a reminder to get in touch with someone yourself.
// Nothing here sends anything, drafts a message or links to a send: the sweep in tests/marketing-message-limits.test.ts
// keeps `.send(` out of this file. Every task belongs to the owner (no assignment).
//
// AFTER_SALE: the daily job makes one task per completed sale that links to a known contact (same rules as the "people
// who bought from you" group, segments.ts), due `followUpAfterSaleDays` days after the sale. To avoid a backlog it only
// looks at sales whose check-in day fell in the last LOOKBACK_DAYS days, so switching it on never floods the list with
// old sales. MANUAL: the owner adds a person, a due date and a short note.
import type { Prisma } from '@prisma/client'
import { currentShopKey } from '@/lib/shop-key'
import { WebsiteError } from '@/lib/website/http'
import { writeAudit, type Db } from './audit'
import { consentSummary, CONSENT_CHANNELS } from './consent'
import { OPEN_STATUSES } from './enquiries'
import { countedSales, linkSales } from './segments'
import { getSettings } from './settings'
import { asObject, date, onlyKeys, text } from './validate'

export const LOOKBACK_DAYS = 3
const DAY = 86_400_000
export const FOLLOW_UP_VIEWS = ['due', 'later', 'done'] as const
export type FollowUpView = (typeof FOLLOW_UP_VIEWS)[number]

const CHANNEL_WORDS: Record<string, string> = { WHATSAPP: 'WhatsApp', SMS: 'text', EMAIL: 'email' }

/** One short phrase about what this person agreed to, for offers. Never a phone number. */
export function permissionWords(rows: { id: number; channel: string; purpose: string | null; status: string; recordedAt: Date }[]): string {
  const s = consentSummary(rows, 'PROMOTION')
  const yes = CONSENT_CHANNELS.filter((c) => s[c] === 'OPTED_IN').map((c) => CHANNEL_WORDS[c])
  if (yes.length) return `Said yes to offers by ${yes.join(' and ')}`
  if (CONSENT_CHANNELS.some((c) => s[c] === 'OPTED_OUT')) return 'Said stop to offers'
  return 'Has not said yes to offers'
}

export interface FollowUpItem {
  key: string
  /** AFTER_SALE | MANUAL | ENQUIRY (an enquiry's own follow-up date, shown read only) */
  kind: string
  id: number
  title: string
  /** The person, or null when erased or unknown. Never a phone number. */
  who: string | null
  permission: string | null
  dueAt: string
  status: string
  note: string | null
  /** Where to go for more: the enquiry, for enquiry follow-ups. */
  href: string | null
  /** The person's contact, so their name links to it. Null when erased or unknown. */
  contactHref: string | null
}

const whoOf = (c: { name: string | null; erasedAt: Date | null } | null) => (!c || c.erasedAt ? null : c.name?.trim() || 'Someone with no name saved')

/** The list for the Follow-ups page and the Overview card, due first. */
export async function listFollowUps(db: Db, opts: { view?: FollowUpView; now?: Date; limit?: number } = {}): Promise<{ items: FollowUpItem[]; total: number }> {
  const now = opts.now ?? new Date()
  const view = opts.view ?? 'due'
  const shopKey = currentShopKey()
  const where: Prisma.MarketingFollowUpWhereInput = { shopKey }
  if (view === 'done') where.status = { in: ['DONE', 'SKIPPED'] }
  else { where.status = 'OPEN'; where.dueAt = view === 'due' ? { lte: now } : { gt: now } }
  const tasks = await db.marketingFollowUp.findMany({
    where, orderBy: view === 'done' ? { closedAt: 'desc' } : { dueAt: 'asc' }, take: 200,
    include: { contact: { select: { id: true, name: true, erasedAt: true, consents: { select: { id: true, channel: true, purpose: true, status: true, recordedAt: true } } } } },
  })
  const items: FollowUpItem[] = tasks.map((t) => {
    const who = whoOf(t.contact)
    return {
      key: `task-${t.id}`, kind: t.kind, id: t.id,
      title: `${t.kind === 'AFTER_SALE' ? 'Check in with' : 'Get in touch with'} ${who ?? (t.contact?.erasedAt ? 'someone whose details were erased' : 'a buyer')}${t.kind === 'AFTER_SALE' ? ' about their purchase' : ''}`,
      who, permission: t.contact && !t.contact.erasedAt ? permissionWords(t.contact.consents) : null,
      dueAt: t.dueAt.toISOString(), status: t.status, note: t.note, href: null,
      contactHref: who && t.contact ? `/marketing/contacts?contact=${t.contact.id}` : null,
    }
  })
  if (view !== 'done') {
    // Enquiry follow-up dates already live on the enquiry; they are shown here, not copied.
    const enq = await db.marketingEnquiry.findMany({
      where: { shopKey, status: { in: [...OPEN_STATUSES] }, nextFollowUpAt: view === 'due' ? { lte: now } : { gt: now } },
      orderBy: { nextFollowUpAt: 'asc' }, take: 200,
      select: { id: true, nextFollowUpAt: true, customerName: true, contact: { select: { id: true, name: true, erasedAt: true, consents: { select: { id: true, channel: true, purpose: true, status: true, recordedAt: true } } } } },
    })
    for (const e of enq) {
      const who = e.contact ? whoOf(e.contact) : e.customerName?.trim() || null
      items.push({ key: `enquiry-${e.id}`, kind: 'ENQUIRY', id: e.id, title: who ? `Answer ${who}'s enquiry` : 'Answer an enquiry', who, permission: e.contact && !e.contact.erasedAt ? permissionWords(e.contact.consents) : null, dueAt: (e.nextFollowUpAt as Date).toISOString(), status: 'OPEN', note: null, href: `/marketing/enquiries/${e.id}`, contactHref: e.contact && !e.contact.erasedAt ? `/marketing/contacts?contact=${e.contact.id}` : null })
    }
    items.sort((x, y) => x.dueAt.localeCompare(y.dueAt))
  }
  return { items: opts.limit ? items.slice(0, opts.limit) : items, total: items.length }
}

/** The owner adds a task: a person, a due date and a short note. */
export async function createFollowUp(db: Db, body: unknown, actor: string): Promise<{ id: number }> {
  const o = asObject(body)
  onlyKeys(o, ['contactId', 'dueAt', 'note'])
  if (typeof o.contactId !== 'number' || !Number.isInteger(o.contactId)) throw new WebsiteError(400, 'Choose the person to get in touch with.', { field: 'contactId' })
  const c = await db.marketingContact.findUnique({ where: { id: o.contactId }, select: { shopKey: true, erasedAt: true } })
  if (!c || c.shopKey !== currentShopKey()) throw new WebsiteError(404, 'Contact not found')
  if (c.erasedAt) throw new WebsiteError(409, 'This person was erased, so no follow-up can be added for them.')
  const dueAt = date(o.dueAt ?? null, 'dueAt')
  if (!dueAt) throw new WebsiteError(400, 'Choose when to get in touch.', { field: 'dueAt' })
  const note = text(o.note, 'A short note', 200)
  const t = await db.marketingFollowUp.create({ data: { shopKey: currentShopKey(), kind: 'MANUAL', contactId: o.contactId, dueAt, note, createdBy: actor } })
  await writeAudit(db, { actor, action: 'followup.create', entity: 'followup', entityId: t.id })
  return { id: t.id }
}

/** Done, or Not needed. Only an open task of this shop; a second press changes nothing. */
export async function closeFollowUp(db: Db, id: number, action: string, actor: string): Promise<{ status: string; changed: boolean }> {
  if (action !== 'done' && action !== 'skip') throw new WebsiteError(400, 'Choose Done or Not needed.')
  const t = await db.marketingFollowUp.findUnique({ where: { id }, select: { shopKey: true, status: true } })
  if (!t || t.shopKey !== currentShopKey()) throw new WebsiteError(404, 'Follow-up not found')
  const status = action === 'done' ? 'DONE' : 'SKIPPED'
  const r = await db.marketingFollowUp.updateMany({ where: { id, status: 'OPEN' }, data: { status, closedBy: actor, closedAt: new Date() } })
  if (r.count === 0) return { status: t.status, changed: false }
  await writeAudit(db, { actor, action: `followup.${action}`, entity: 'followup', entityId: id })
  return { status, changed: true }
}

/**
 * The daily job: one AFTER_SALE task per completed sale (not refunded in full) that links to a known, not erased
 * contact, due `followUpAfterSaleDays` after the sale, for sales whose check-in day fell within the last LOOKBACK_DAYS
 * days. Off when the owner switched it off. Repeat-safe (one task per sale); the activity row holds the count only.
 */
export async function makeDueFollowUps(db: Db, now: Date = new Date(), actor = 'system'): Promise<{ enabled: boolean; made: number }> {
  const s = await getSettings(db)
  if (!s.followUpAfterSaleEnabled) return { enabled: false, made: 0 }
  const lastSale = new Date(now.getTime() - s.followUpAfterSaleDays * DAY)
  const sales = await countedSales(db, { gte: new Date(lastSale.getTime() - LOOKBACK_DAYS * DAY), lte: lastSale })
  const links = await linkSales(db, sales)
  const rows = sales.filter((x) => links.has(x.id)).map((x) => ({
    shopKey: currentShopKey(), kind: 'AFTER_SALE', saleId: x.id, contactId: (links.get(x.id) as number[])[0],
    dueAt: new Date(x.saleDate.getTime() + s.followUpAfterSaleDays * DAY), createdBy: actor,
  }))
  const made = rows.length ? (await db.marketingFollowUp.createMany({ data: rows, skipDuplicates: true })).count : 0
  if (made > 0) await writeAudit(db, { actor, action: 'followup.make_due', entity: 'followup', detail: { made } })
  return { enabled: true, made }
}
