// ZP-1668: an owner's messages from Vyra, in the business's own database. Server only. They are worked out when the owner looks or
// when Vyra makes its daily list (server/messages.ts), so no nightly job can fail. The app itself sends nothing to anybody.
import type { PrismaClient } from '@prisma/client'
import { HARARE_OFFSET_MS, storedShopDay } from '@/lib/shop-day'
import { normalizePhone } from '@/lib/marketing/consent'
import { WebsiteError } from '@/lib/website/error'
import { tellOfVisits } from '@/lib/support/visit-notice'
import { readWebsites } from '@/lib/websites/store'
import { lineText, money, type BillLine, type Granted } from './bill'
import { safeWords } from './safe-words'
import { messagesDue, type Facts, type Message } from './messages'
import { planDay, readPlans } from './service'
import { NO_PLAN, websiteService, type OwnerMessageRow } from './stages'

const DAY = 86_400_000

/** Writes down what is new and returns what is true today. Asking twice, or two people at once, changes nothing. */
export async function syncMessages(db: PrismaClient, hosts: Record<string, string>, use?: Facts['use'], today = planDay()): Promise<Message[]> {
  const localDay = (d: Date) => new Date(d.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10)
  const recent = new Date(Date.now() - 10 * DAY)
  const [plans, websites, made, paid, added, billed] = await Promise.all([
    readPlans(db), readWebsites(db, hosts), db.website.findMany({ select: { id: true, createdAt: true } }),
    db.servicePlanChange.findMany({ where: { kind: 'PAID', createdAt: { gte: recent }, OR: [{ reference: null }, { NOT: { reference: { startsWith: 'V-' } } }] } }),
    db.studioEntry.findMany({ where: { kind: 'FUND', createdAt: { gte: recent }, NOT: { eventId: { startsWith: 'bill-' } } } }),
    db.vyraBillEntry.findMany({ where: { kind: { in: ['PAID', 'RETURNED'] }, createdAt: { gte: recent } }, include: { bill: { include: { entries: { where: { kind: 'PAID' } } } } } }),
  ])
  const born = new Map(made.map((w) => [w.id, w.createdAt.getTime()]))
  const due = messagesDue({
    today, use,
    bills: billed.map((e) => ({ number: e.bill.number, day: localDay(e.createdAt), back: e.kind === 'RETURNED', amount: money(e.bill.cents), lines: (e.bill.lines as unknown as BillLine[]).map((l, i) => lineText(l, (e.bill.entries[0].granted as unknown as Granted[])[i])) })),
    credits: added.map((e) => ({ id: e.id, day: localDay(e.createdAt), credits: e.available })),
    websites: websites.map((w) => { const p = plans.get(websiteService(w.id)); return { service: websiteService(w.id), name: w.name, open: w.open, privateDays: Math.floor((Date.now() - born.get(w.id)!) / DAY), plan: p ?? NO_PLAN, hold: !!p?.hold } }),
    payments: paid.map((p) => ({ id: p.id, service: p.service, day: localDay(p.createdAt), paidUntil: storedShopDay(p.paidUntil!), amount: /^USD \d+(\.\d\d)?$/.test(p.note ?? '') ? p.note : null })),
  })
  if (due.length) await db.ownerMessage.createMany({ data: due, skipDuplicates: true })
  await tellOfVisits(db)
  return due
}

export async function readMessages(db: PrismaClient): Promise<OwnerMessageRow[]> {
  const rows = await db.ownerMessage.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30 })
  return rows.map((m) => ({ id: m.id, kind: m.kind, title: m.title, text: m.text, day: new Date(m.createdAt.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10), seen: m.seenAt !== null }))
}
/** Only the ones the owner's screen showed: a newer one stays new. */
export const markSeen = async (db: PrismaClient, upTo: number): Promise<void> => void (await db.ownerMessage.updateMany({ where: { id: { lte: upTo }, seenAt: null }, data: { seenAt: new Date() } }))

/** The number where Vyra writes to this owner. The owner gives it; empty takes it away. */
export async function savePhone(db: PrismaClient, userId: number, raw: unknown): Promise<string | null> {
  const empty = typeof raw === 'string' && !raw.trim(), phone = empty ? null : normalizePhone(raw)
  if (!empty && !phone) throw new WebsiteError(400, 'Write your WhatsApp number, for example 077 123 4567.', { fieldErrors: { phone: 'Write your WhatsApp number, for example 077 123 4567.' } })
  await db.user.update({ where: { id: userId }, data: { phone } })
  return phone
}

/** After this many failures a person must call instead. */
export const CALL_AFTER = 3
export type Told = 'sent' | 'failed'
/** Vyra writes down what happened to one message. A second "sent" changes nothing. */
export async function noteTold(db: PrismaClient, id: number, what: Told, who: string, why = ''): Promise<void> {
  const m = await db.ownerMessage.findUnique({ where: { id } })
  if (!m) throw new Error('This business has no such message.')
  if (m.sentAt) { if (what === 'failed') throw new Error('It is written down as sent.'); return }
  if (what === 'failed' && !why.trim()) throw new Error('Say what went wrong.')
  await db.ownerMessage.updateMany({ where: { id, sentAt: null }, data: what === 'sent' ? { sentAt: new Date(), sentBy: safeWords(who) } : { tries: { increment: 1 }, lastProblem: `${safeWords(why)} (${safeWords(who)})` } })
}
