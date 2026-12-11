// ZP-1120 (MM-15-AC5): export, erase and retention for people's personal data. Server only.
// "export/delete/retention processes preserve required financial audit data with restricted personal fields."
//
// What is personal here: a contact's name, phone, email and notes; an enquiry's customer name, phone, message, source
// evidence and possible matches; free text in consent evidence, enquiry events and send errors.
// What is kept, always: sales and their attribution (the financial record, MM-13), the fact and date of each consent
// or opt-out (proof for MM-12), which messages went to whom by record number, enquiry outcomes and sale links, and the
// activity log (it never holds personal values: audit.ts masks them).
import { Prisma } from '@prisma/client'
import { currentShopKey } from '@/lib/shop-key'
import { WebsiteError } from '@/lib/website/http'
import { writeAudit, type Db } from './audit'
import { CONSENT_CHANNELS, consentSummary } from './consent'
import { clearConsentEvidence } from './consent-records'

/** How an erased contact is shown wherever a name would be. */
export const ERASED_NAME = 'Erased contact'

const CONSENT_WORDS: Record<string, string> = { OPTED_IN: 'yes', OPTED_OUT: 'no (opted out)', NONE: 'not asked' }
const CHANNEL_WORDS: Record<string, string> = { WHATSAPP: 'WhatsApp', SMS: 'Text messages', EMAIL: 'Email' }

/**
 * One CSV cell. Quoted when needed; a cell a spreadsheet would run as a formula (it starts with =, +, -, @, a tab or
 * a carriage return) gets a leading apostrophe, so opening the file never runs anything.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** All contacts of this shop that are not erased, as CSV, with the current permission per channel. */
export async function exportContacts(db: Db, actor: string): Promise<{ csv: string; count: number }> {
  const rows = await db.marketingContact.findMany({ where: { shopKey: currentShopKey(), erasedAt: null }, include: { consents: true }, orderBy: { id: 'asc' } })
  const head = ['Number', 'Name', 'Phone', 'Email', 'Added from', 'Added on',
    ...CONSENT_CHANNELS.map((c) => `Offers by ${CHANNEL_WORDS[c]}`), ...CONSENT_CHANNELS.map((c) => `Feedback requests by ${CHANNEL_WORDS[c]}`)]
  const lines = [head.map(csvCell).join(',')]
  for (const c of rows) {
    const promo = consentSummary(c.consents)
    const feedback = consentSummary(c.consents, 'FEEDBACK')
    lines.push([c.id, c.name, c.phone, c.email, c.source.toLowerCase(), c.createdAt,
      ...CONSENT_CHANNELS.map((ch) => CONSENT_WORDS[promo[ch]]), ...CONSENT_CHANNELS.map((ch) => CONSENT_WORDS[feedback[ch]])].map(csvCell).join(','))
  }
  // The activity log says that a file was taken and how many people were in it, never who.
  await writeAudit(db, { actor, action: 'contacts.export', entity: 'contact', detail: { count: rows.length } })
  return { csv: `${lines.join('\r\n')}\r\n`, count: rows.length }
}

export interface EraseResult { contactId: number; alreadyErased: boolean; enquiries: number; consents: number; messages: number }

/** Clear the personal fields of these enquiries and the free text of their events. Returns how many changed. */
async function clearEnquiries(db: Db, where: { contactId?: number; ids?: number[] }): Promise<number> {
  const enquiries = await db.marketingEnquiry.findMany({ where: { shopKey: currentShopKey(), ...(where.contactId ? { contactId: where.contactId } : {}), ...(where.ids ? { id: { in: where.ids } } : {}) }, select: { id: true } })
  const ids = enquiries.map((e) => e.id)
  if (ids.length === 0) return 0
  await db.marketingEnquiry.updateMany({ where: { id: { in: ids } }, data: { customerName: null, customerPhone: null, message: null, sourceEvidence: null, contactCandidates: [], needsContactReview: false } })
  await db.marketingEnquiryEvent.updateMany({ where: { enquiryId: { in: ids }, NOT: { detail: { equals: Prisma.DbNull } } }, data: { detail: Prisma.DbNull } })
  return ids.length
}

/**
 * Erase one person: their name, phone, email and notes go for good, and so does personal text about them elsewhere.
 * Kept: the contact's record number and erase date; each consent row's channel, purpose, status, method and date
 * (the proof of an opt-out), without its evidence text; enquiries' status, products, campaign, tracking tag and sale
 * link; message recipient rows (status, date, provider number), without error text; sales and attribution untouched.
 * Owner only (the route checks). Repeat-safe: erasing an erased contact changes nothing and says so.
 */
export async function eraseContact(db: Db, id: number, actor: string, reason: string | null): Promise<EraseResult> {
  const c = await db.marketingContact.findUnique({ where: { id }, select: { id: true, shopKey: true, erasedAt: true } })
  if (!c || c.shopKey !== currentShopKey()) throw new WebsiteError(404, 'Contact not found')
  if (c.erasedAt) return { contactId: id, alreadyErased: true, enquiries: 0, consents: 0, messages: 0 }
  const run = async (tx: Db): Promise<EraseResult> => {
    await tx.marketingContact.update({ where: { id }, data: { name: null, phone: null, email: null, notes: null, erasedAt: new Date() } })
    const consents = await clearConsentEvidence(tx, id)
    const messages = (await tx.marketingBroadcastRecipient.updateMany({ where: { contactId: id, error: { not: null } }, data: { error: null } })).count
    const enquiries = await clearEnquiries(tx, { contactId: id })
    // ZP-1128: their open follow-ups go; closed ones keep only the fact that they were done (the note is free text).
    const followUps = (await tx.marketingFollowUp.deleteMany({ where: { contactId: id, status: 'OPEN' } })).count
    await tx.marketingFollowUp.updateMany({ where: { contactId: id, note: { not: null } }, data: { note: null } })
    await writeAudit(tx, { actor, action: 'contact.erase', entity: 'contact', entityId: id, detail: { enquiriesCleared: enquiries, consentNotesCleared: consents, sendErrorsCleared: messages, followUpsRemoved: followUps }, reason: reason ?? 'The owner erased this person.' })
    return { contactId: id, alreadyErased: false, enquiries, consents, messages }
  }
  return '$transaction' in db ? (db as unknown as { $transaction: <T>(fn: (tx: Db) => Promise<T>) => Promise<T> }).$transaction(run) : run(db)
}

export interface RetentionResult { enabled: boolean; enquiries: number; sendErrors: number }

const monthsAgo = (now: Date, months: number) => { const d = new Date(now); d.setUTCMonth(d.getUTCMonth() - months); return d }

/**
 * The retention clean-up, run by the daily marketing job. Does nothing unless the owner turned it on in Settings.
 * Closed enquiries (won or lost) untouched for `enquiryRetentionMonths` lose their personal fields, as when a person
 * is erased; send error text older than `sendErrorRetentionMonths` is cleared. Nothing is deleted, sales and the
 * activity log are never touched, and the activity row holds counts only.
 */
export async function applyRetention(db: Db, now: Date = new Date(), actor = 'system'): Promise<RetentionResult> {
  const s = await db.marketingSettings.findUnique({ where: { shopKey: currentShopKey() }, select: { retentionEnabled: true, enquiryRetentionMonths: true, sendErrorRetentionMonths: true } })
  if (!s?.retentionEnabled) return { enabled: false, enquiries: 0, sendErrors: 0 }
  const old = await db.marketingEnquiry.findMany({
    where: {
      shopKey: currentShopKey(), status: { in: ['WON', 'LOST'] }, updatedAt: { lt: monthsAgo(now, s.enquiryRetentionMonths) },
      OR: [{ customerName: { not: null } }, { customerPhone: { not: null } }, { message: { not: null } }, { sourceEvidence: { not: null } }],
    },
    select: { id: true },
  })
  const enquiries = await clearEnquiries(db, { ids: old.map((e) => e.id) })
  const sendErrors = (await db.marketingBroadcastRecipient.updateMany({
    where: { error: { not: null }, updatedAt: { lt: monthsAgo(now, s.sendErrorRetentionMonths) }, broadcast: { shopKey: currentShopKey() } },
    data: { error: null },
  })).count
  if (enquiries + sendErrors > 0) {
    await writeAudit(db, { actor, action: 'privacy.retention', entity: 'settings', entityId: 1, detail: { enquiriesCleared: enquiries, sendErrorsCleared: sendErrors }, reason: `Personal details older than the retention periods in Settings (${s.enquiryRetentionMonths} and ${s.sendErrorRetentionMonths} months).` })
  }
  return { enabled: true, enquiries, sendErrors }
}
