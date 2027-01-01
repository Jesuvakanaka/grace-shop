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
// - every try is written down BEFORE the sender is asked. A try without an end (the program stopped, or the result could
//   not be written) and a try without an answer may have arrived: the sender is asked whether it did, and only a clear
//   "it did not" allows another try. A sender that cannot say leaves it to a person. Never sent again on a guess;
// - what went wrong is kept as one word of our own list, never the sender's text, which can carry an address;
// - what stopped being true is not sent.
import type { OwnerMessage, PrismaClient } from '@prisma/client'
import { WebsiteError } from '@/lib/website/error'
import { CALL_AFTER, syncMessages } from './message-store'
import { letter, type MessageKind } from './messages'
import { maskAddress } from './safe-words'

export { maskAddress }

/** Kinds an owner can do without outside the app. Everything else is about their money, their website being online, or who came in. */
export const OPTIONAL: ReadonlySet<string> = new Set<MessageKind>(['private', 'visits', 'storage'])
export const isOptional = (kind: string): boolean => OPTIONAL.has(kind)

/** Minutes to wait after the first, second and third failure. */
export const WAIT_MINUTES = [15, 60, 240] as const
/** While one run works on a message, no other run touches it. */
export const CLAIM_MINUTES = 5

/** One try may take this long. Far below CLAIM_MINUTES, so a hold that ran out means the program stopped, not that it is slow. */
export const SEND_MS = 60_000

/** Everything that is ever kept or shown about a failed try. A sender's own words are not: they can carry an address. */
export const PROBLEMS = {
  refused: 'The provider refused the message.',
  'bad-address': 'The provider does not accept this address.',
  'wrong-business': 'The address is not of this business.',
  busy: 'The provider was busy.',
  'no-answer': 'No answer from the sender.',
  'not-delivered': 'The provider says it did not arrive.',
  other: 'Sending failed.',
} as const
export type ProblemCode = keyof typeof PROBLEMS
export const problemCode = (x: unknown): ProblemCode => (typeof x === 'string' && Object.hasOwn(PROBLEMS, x) ? (x as ProblemCode) : 'other')

export interface Notice { business: string; key: string; to: string; subject: string; text: string }
export type SendResult = { ok: true } | { ok: false; code: ProblemCode; unknown?: boolean }
export type Arrived = 'delivered' | 'not-delivered' | 'unknown'
/**
 * `key` is the same for every try of one message: a provider that got it twice must deliver it once.
 * `check` asks the provider whether that key arrived. A sender without it can never clear a doubt: a person does.
 */
export interface Sender { channel: 'email'; send(n: Notice): Promise<SendResult>; check?(n: { business: string; key: string }): Promise<Arrived> }

const EMAIL = /^[^\s@<>"',;]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/i
/** The address as kept, or null when it is not one. */
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const a = raw.trim().toLowerCase()
  return a.length <= 254 && EMAIL.test(a) ? a : null
}

export interface DeliveryReport { sent: number; confirmed: number; failed: number; unknown: number; skipped: number; escalated: number; waiting: number; busy: number }

export interface Outside { held: OwnerMessage[]; owner: { fullName: string; email: string | null; phone: string | null; noticesOptionalOff: boolean } | null; open: OwnerMessage[] }
/**
 * What may go to the owner outside the app right now. The ONE place that decides it, for the program that sends by itself
 * and for the list a person sends from: true today, not sent, and wanted by the owner as they say it NOW (not as they said
 * it when the message was written). What an owner must know is always wanted.
 */
export async function outsideNow(db: PrismaClient, websites: Record<string, string>): Promise<Outside> {
  const due = await syncMessages(db, websites)
  const owner = await db.user.findFirst({ where: { role: 'OWNER', active: true }, orderBy: { id: 'asc' }, select: { fullName: true, email: true, phone: true, noticesOptionalOff: true } })
  // Messages that do not come from the plan (somebody from Vyra came in) are true until they are told.
  const open = await db.ownerMessage.findMany({ where: { sentAt: null, OR: [{ key: { in: due.map((m) => m.key) } }, { kind: 'support' }] }, orderBy: { id: 'asc' } })
  const no = (m: OwnerMessage) => isOptional(m.kind) && owner?.noticesOptionalOff === true
  return { owner, open: open.filter((m) => !no(m)), held: open.filter(no) }
}

const within = <T>(work: Promise<T>, ms: number): Promise<T> => new Promise((done, fail) => {
  const t = setTimeout(() => fail(new Error('too long')), ms)
  work.then((v) => { clearTimeout(t); done(v) }, (e) => { clearTimeout(t); fail(e) })
})

/**
 * One round for one business. Safe to run as often as wanted, by two runs at once, and again after a run that stopped halfway.
 * `business.id` is the name the sender knows it by; `websites` as in the directory.
 */
export async function deliverDue(db: PrismaClient, business: { id: string; websites: Record<string, string> }, sender: Sender, now = new Date(), who = 'automatic', sendMs = SEND_MS): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, confirmed: 0, failed: 0, unknown: 0, skipped: 0, escalated: 0, waiting: 0, busy: 0 }
  const { open, held } = await outsideNow(db, business.websites)
  // What the owner does not want outside the app stays in the app. Written down the first time, counted every time.
  report.skipped = held.length
  if (held.some((m) => !m.skippedAt)) await db.ownerMessage.updateMany({ where: { id: { in: held.map((m) => m.id) }, skippedAt: null }, data: { skippedAt: now } })
  // A message that stopped being true (it was paid) is not sent. But a try of it that has no known end is still asked about,
  // so that the record says whether the owner got it.
  const known = new Set([...open, ...held].map((m) => m.id))
  const doubts = await db.ownerMessageAttempt.findMany({ where: { outcome: { in: ['STARTED', 'UNKNOWN'] }, message: { sentAt: null, escalatedAt: null } }, select: { messageId: true }, distinct: ['messageId'] })
  const gone = new Set(doubts.map((d) => d.messageId).filter((id) => !known.has(id)))
  const past = gone.size ? await db.ownerMessage.findMany({ where: { id: { in: [...gone] } }, orderBy: { id: 'asc' } }) : []
  for (const m of [...open, ...past]) {
    if (m.escalatedAt) continue
    if (m.nextTryAt && m.nextTryAt > now) { report.waiting++; continue }
    // Held by this run only: a second run that comes now finds it taken.
    const until = new Date(now.getTime() + CLAIM_MINUTES * 60_000)
    // The row as it is NOW decides, not as this round read it: another round may have tried, and set a wait, in between.
    const mine = await db.ownerMessage.updateMany({ where: { id: m.id, sentAt: null, escalatedAt: null, AND: [{ OR: [{ claimedUntil: null }, { claimedUntil: { lte: now } }] }, { OR: [{ nextTryAt: null }, { nextTryAt: { lte: now } }] }] }, data: { claimedUntil: until } })
    if (!mine.count) { report.busy++; continue }
    const tries = (await db.ownerMessage.findUniqueOrThrow({ where: { id: m.id }, select: { tries: true } })).tries
    const key = `${business.id}:${m.key}`, by = `${who} (${sender.channel})`
    const end = (data: Parameters<typeof db.ownerMessage.update>[0]['data']) => db.ownerMessage.update({ where: { id: m.id }, data: { ...data, claimedUntil: null } })
    const escalate = (why: string) => end({ escalatedAt: now, escalatedWhy: why })
    /** A try that clearly did not arrive: wait and try again, or after the third a person calls. Returns the message's new state. */
    const failedNow = (code: ProblemCode, tries: number) => {
      const over = tries >= CALL_AFTER
      report.failed++; if (over) report.escalated++
      return { tries, lastProblem: `${PROBLEMS[code]} (${who})`, claimedUntil: null, ...(over ? { escalatedAt: now, escalatedWhy: `Sending failed ${tries} times. Call the owner.`, nextTryAt: null } : { nextTryAt: new Date(now.getTime() + WAIT_MINUTES[tries - 1] * 60_000) }) }
    }
    try {
      // Read now, from this business's own database: never an address or a choice remembered from elsewhere.
      const owner = await db.user.findFirst({ where: { role: 'OWNER', active: true }, orderBy: { id: 'asc' }, select: { fullName: true, email: true, noticesOptionalOff: true } })
      if (!gone.has(m.id) && isOptional(m.kind) && owner?.noticesOptionalOff) { await end({ skippedAt: now }); report.skipped++; continue }
      const before = await db.ownerMessageAttempt.findMany({ where: { messageId: m.id }, orderBy: { id: 'asc' }, select: { outcome: true, recipient: true } })
      if (before.some((a) => a.outcome === 'SENT')) { await end({ sentAt: now, sentBy: by, nextTryAt: null }); report.confirmed++; continue }
      const last = before.at(-1)
      if (last && (last.outcome === 'STARTED' || last.outcome === 'UNKNOWN')) {
        // It may have arrived. Nothing is sent now: the sender is asked, and only a clear answer moves it on.
        let arrived: Arrived = 'unknown'
        if (sender.check) { try { const said = await within(sender.check({ business: business.id, key }), sendMs); arrived = said === 'delivered' || said === 'not-delivered' ? said : 'unknown' } catch { arrived = 'unknown' } }
        const attempt = { messageId: m.id, channel: sender.channel, recipient: last.recipient, by: `${who} (asked the sender)`, at: now }
        if (arrived === 'delivered') {
          await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'SENT' } }), db.ownerMessage.update({ where: { id: m.id }, data: { sentAt: now, sentBy: by, nextTryAt: null, claimedUntil: null } })])
          report.confirmed++
        } else if (arrived === 'not-delivered') {
          // No longer true: written down as not arrived, and that is the end of it. Nothing is tried again.
          await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'FAILED', problem: 'not-delivered' } }), db.ownerMessage.update({ where: { id: m.id }, data: gone.has(m.id) ? { claimedUntil: null, nextTryAt: null } : failedNow('not-delivered', tries + 1) })])
        } else {
          await escalate(last.outcome === 'STARTED' ? 'A try was started and its end was never written down: it may have arrived. Check before anything is sent again.' : 'No answer from the sender: it may have arrived. Check before anything is sent again.'); report.escalated++
        }
        continue
      }
      if (gone.has(m.id)) { await end({}); continue } // another round cleared the doubt meanwhile: nothing to send
      const to = cleanEmail(owner?.email)
      if (!owner || !to) { await escalate(owner ? 'The owner has given no email address.' : 'This business has no owner who can sign in.'); report.escalated++; continue }
      const attempt = { messageId: m.id, channel: sender.channel, recipient: maskAddress(to), by: who, at: now }
      // Written and kept before the sender is asked. If this cannot be written, nothing is sent.
      await db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'STARTED' } })
      let result: SendResult
      try { const said = await within(sender.send({ business: business.id, key, to, subject: m.title, text: letter(owner.fullName.split(' ')[0] || 'there', m) }), sendMs); result = said?.ok === true ? { ok: true } : said?.ok === false ? { ok: false, code: problemCode(said.code), unknown: said.unknown === true } : { ok: false, code: 'no-answer', unknown: true } } // not an answer at all: a doubt
      catch { result = { ok: false, code: 'no-answer', unknown: true } } // the error's own words are not kept
      if (result.ok) {
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'SENT' } }), db.ownerMessage.update({ where: { id: m.id }, data: { sentAt: now, sentBy: by, nextTryAt: null, claimedUntil: null } })])
        report.sent++
      } else if (result.unknown) {
        // A sender that can be asked is asked at the next round; one that cannot leaves it to a person now.
        const ask = sender.check ? { nextTryAt: new Date(now.getTime() + WAIT_MINUTES[0] * 60_000) } : { escalatedAt: now, escalatedWhy: 'No answer from the sender: it may have arrived. Check before anything is sent again.' }
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'UNKNOWN', problem: result.code } }), db.ownerMessage.update({ where: { id: m.id }, data: { lastProblem: `${PROBLEMS[result.code]} (${who})`, claimedUntil: null, ...ask } })])
        report.unknown++; if (!sender.check) report.escalated++
      } else {
        await db.$transaction([db.ownerMessageAttempt.create({ data: { ...attempt, outcome: 'FAILED', problem: result.code } }), db.ownerMessage.update({ where: { id: m.id }, data: failedNow(result.code, tries + 1) })])
      }
    } catch (error) {
      // Whatever went wrong here, the message is let go so that the next round can take it. A try that was started stays
      // written down, so that round asks before it sends.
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
