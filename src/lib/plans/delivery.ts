// ZP-1668: Vyra's notices to an owner, sent by itself. Server only. The message store (message-store.ts) decides WHAT is
// true today and writes each message once; this file decides whether one goes out, tries, waits, tries again, and hands it
// to a person when it cannot. Nothing here knows a real provider: a sender is passed in. Without one, nothing is sent.
//
// Rules, each with a test in tests/notice-delivery.test.ts:
// - once: a message that went out is never sent again, also when two runs start at the same moment;
// - this business only: the address is read from this business's own database at the moment of sending, and the sender is
//   told which business it is for, so it can refuse an address it does not know for that business;
// - what the owner must know always goes; what is only helpful is not sent to an owner who said no (it stays in the app);
// - a try that failed is tried again later (15 minutes, 1 hour, 4 hours), then a person must call;
// - no answer is not a failure: it may have arrived, so it is never sent again by itself. A person checks;
// - what stopped being true is not sent.
import type { PrismaClient } from '@prisma/client'
import { WebsiteError } from '@/lib/website/error'
import { CALL_AFTER, syncMessages } from './message-store'
import { letter, type MessageKind } from './messages'

/** Kinds an owner can do without outside the app. Everything else is about their money, their website being online, or who came in. */
export const OPTIONAL: ReadonlySet<string> = new Set<MessageKind>(['private', 'visits', 'storage'])
export const isOptional = (kind: string): boolean => OPTIONAL.has(kind)

/** Minutes to wait after the first, second and third failure. */
export const WAIT_MINUTES = [15, 60, 240] as const
/** While one run works on a message, no other run touches it. */
export const CLAIM_MINUTES = 5

export interface Notice { business: string; key: string; to: string; subject: string; text: string }
export type SendResult = { ok: true } | { ok: false; problem: string; unknown?: boolean }
/** `key` is the same for every try of one message: a provider that got it twice must deliver it once. */
export interface Sender { channel: 'email'; send(n: Notice): Promise<SendResult> }

export const maskAddress = (a: string): string => a.replace(/^(.).*(@.*)$/, '$1***$2')
const EMAIL = /^[^\s@<>"',;]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/i
/** The address as kept, or null when it is not one. */
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const a = raw.trim().toLowerCase()
  return a.length <= 254 && EMAIL.test(a) ? a : null
}

export interface DeliveryReport { sent: number; failed: number; unknown: number; skipped: number; escalated: number; waiting: number; busy: number }

/**
 * One round for one business. Safe to run as often as wanted, and by two runs at once.
 * `business.id` is the name the sender knows it by; `websites` as in the directory.
 */
export async function deliverDue(db: PrismaClient, business: { id: string; websites: Record<string, string> }, sender: Sender, now = new Date(), who = 'automatic'): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 }
  const due = await syncMessages(db, business.websites)
  // Messages that do not come from the plan (somebody from Vyra came in) are true until they are told.
  const open = await db.ownerMessage.findMany({ where: { sentAt: null, skippedAt: null, escalatedAt: null, OR: [{ key: { in: due.map((m) => m.key) } }, { kind: 'support' }] }, orderBy: { id: 'asc' } })
  for (const m of open) {
    if (m.nextTryAt && m.nextTryAt > now) { report.waiting++; continue }
    // Held by this run only: a second run that comes now finds it taken.
    const until = new Date(now.getTime() + CLAIM_MINUTES * 60_000)
    const mine = await db.ownerMessage.updateMany({ where: { id: m.id, sentAt: null, skippedAt: null, escalatedAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lte: now } }] }, data: { claimedUntil: until } })
    if (!mine.count) { report.busy++; continue }
    const end = (data: Parameters<typeof db.ownerMessage.update>[0]['data']) => db.ownerMessage.update({ where: { id: m.id }, data: { ...data, claimedUntil: null } })
    const escalate = (why: string) => end({ escalatedAt: now, escalatedWhy: why })
    try {
      // Read now, from this business's own database: never an address remembered from elsewhere.
      const owner = await db.user.findFirst({ where: { role: 'OWNER', active: true }, orderBy: { id: 'asc' }, select: { fullName: true, email: true, noticesOptionalOff: true } })
      if (isOptional(m.kind) && owner?.noticesOptionalOff) { await end({ skippedAt: now }); report.skipped++; continue }
      const before = await db.ownerMessageAttempt.findMany({ where: { messageId: m.id }, orderBy: { id: 'asc' }, select: { outcome: true } })
      if (before.some((a) => a.outcome === 'SENT')) { await end({ sentAt: now, sentBy: `${who} (${sender.channel})` }); continue }
      if (before.some((a) => a.outcome === 'UNKNOWN')) { await escalate('An earlier try got no answer. Check whether it arrived before anything is sent again.'); report.escalated++; continue }
      const to = cleanEmail(owner?.email)
      if (!owner || !to) { await escalate(owner ? 'The owner has given no email address.' : 'This business has no owner who can sign in.'); report.escalated++; continue }
      let result: SendResult
      try { result = await sender.send({ business: business.id, key: `${business.id}:${m.key}`, to, subject: m.title, text: letter(owner.fullName.split(' ')[0] || 'there', m) }) }
      catch (e) { result = { ok: false, problem: e instanceof Error ? e.message.slice(0, 200) : 'The sender stopped.', unknown: true } }
      const attempt = { messageId: m.id, channel: sender.channel, recipient: maskAddress(to), by: who, at: now }
      if (result.ok) {
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'SENT' } }), db.ownerMessage.update({ where: { id: m.id }, data: { sentAt: now, sentBy: `${who} (${sender.channel})`, nextTryAt: null, claimedUntil: null } })])
        report.sent++
      } else if (result.unknown) {
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'UNKNOWN', problem: result.problem } }), db.ownerMessage.update({ where: { id: m.id }, data: { lastProblem: `${result.problem} (${who})`, escalatedAt: now, escalatedWhy: 'No answer from the sender: it may have arrived. Check before anything is sent again.', claimedUntil: null } })])
        report.unknown++; report.escalated++
      } else {
        const tries = m.tries + 1, over = tries >= CALL_AFTER
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'FAILED', problem: result.problem } }), db.ownerMessage.update({ where: { id: m.id }, data: { tries, lastProblem: `${result.problem} (${who})`, claimedUntil: null, ...(over ? { escalatedAt: now, escalatedWhy: `Sending failed ${tries} times. Call the owner.`, nextTryAt: null } : { nextTryAt: new Date(now.getTime() + WAIT_MINUTES[tries - 1] * 60_000) }) } })])
        report.failed++; if (over) report.escalated++
      }
    } catch (error) {
      // Whatever went wrong here, the message is let go so that the next round can take it.
      await db.ownerMessage.updateMany({ where: { id: m.id, claimedUntil: until }, data: { claimedUntil: null } }).catch(() => null)
      throw error
    }
  }
  return report
}

/** Where notices go and whether the helpful ones are wanted. Empty takes the address away. */
export async function saveNoticeChoices(db: PrismaClient, userId: number, d: { email?: unknown; optionalOff?: unknown }): Promise<{ email: string | null; optionalOff: boolean }> {
  const data: { email?: string | null; noticesOptionalOff?: boolean } = {}
  if (d.email !== undefined) {
    const empty = typeof d.email === 'string' && !d.email.trim(), email = empty ? null : cleanEmail(d.email)
    if (!empty && !email) throw new WebsiteError(400, 'Write your email address, for example name@example.com.', { fieldErrors: { email: 'Write your email address, for example name@example.com.' } })
    data.email = email
  }
  if (typeof d.optionalOff === 'boolean') data.noticesOptionalOff = d.optionalOff
  const u = await db.user.update({ where: { id: userId }, data, select: { email: true, noticesOptionalOff: true } })
  return { email: u.email, optionalOff: u.noticesOptionalOff }
}
