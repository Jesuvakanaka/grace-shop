// ZP-1666: a business's Studio credits, in its own database. Server only.
// Work is quoted, the whole quote is set aside once, each delivered part is charged from what was set aside, and the rest
// goes back. Every change takes the one balance row first, so two requests at the same moment are answered one by one.
// A single shop (today's Grace Shop) has no credits: `creditsOn()` is false and nothing here runs.
import type { Prisma, PrismaClient, StudioEntryKind } from '@prisma/client'
import { currentBusiness, multiBusiness } from '@/lib/business-context'
import { hasAgreed, studioAgreement } from '@/lib/plans/agreements'
import { studioIsOff } from '@/lib/plans/service'
import { STUDIO } from '@/lib/plans/stages'
import { openRequest } from './requests'
import { WebsiteError } from '@/lib/website/error'
import { FREE_BEFORE_REVIEW, type Reason } from './again'
import { PHOTO_CREDITS, quote, unitPrice, type StudioBalance, type Unit } from './prices'
import { sampleAi } from './sample'

type Tx = Prisma.TransactionClient

export const creditsOn = (): boolean => multiBusiness() && currentBusiness() !== null

/** The balance, locked until the transaction ends. */
async function lock(tx: Tx): Promise<{ available: number; held: number; monthlyLimit: number | null }> {
  const [row] = await tx.$queryRaw<{ available: number; held: number; monthlyLimit: number | null }[]>`SELECT available, held, "monthlyLimit" FROM "StudioAccount" WHERE id = 1 FOR UPDATE`
  if (!row) throw new Error('The Studio balance is missing.')
  return row
}

type Entry = { eventId: string; kind: StudioEntryKind; available: number; held: number; draftId?: number; unit?: Unit; actor: string }
/** Writes one change, and the balance with it. Call `lock` first. */
async function write(tx: Tx, e: Entry): Promise<void> {
  await tx.studioEntry.create({ data: e })
  if (e.available || e.held) await tx.studioAccount.update({ where: { id: 1 }, data: { available: { increment: e.available }, held: { increment: e.held } } })
  // Credits that come back (set aside and not used, or a charge undone) belong first to a bill whose money has already
  // gone back while they were in use: nobody has paid for them any more (ZP-1666, checkpoint 25). Only credits that
  // were set aside or charged BEFORE that bill's money went back: what was bought and used afterwards is the owner's.
  if ((e.kind === 'RELEASE' || e.kind === 'REVERSAL') && e.available > 0) {
    const owed = await owedNow(tx)
    if (!owed.length) return
    // When these credits left the balance: the first time they were set aside for this draft (and photo), or, for a
    // charge undone by a person at Vyra (no draft), unknown, which counts as before.
    const began = e.draftId === undefined ? null : (await tx.studioEntry.findFirst({ where: { draftId: e.draftId, kind: 'HOLD' }, orderBy: { id: 'asc' }, select: { createdAt: true } }))?.createdAt ?? null
    let left = e.available
    for (const o of owed) {
      if (left <= 0) break
      if (began && began >= o.since) continue
      const some = Math.min(left, o.owes); left -= some
      await tx.studioEntry.create({ data: { eventId: `bill-${o.number}-back-${e.eventId}`, kind: 'REFUND', available: -some, held: 0, actor: e.actor } })
      await tx.studioAccount.update({ where: { id: 1 }, data: { available: { decrement: some } } })
    }
  }
}

/**
 * Credits of bills whose money went back while the credits were used or set aside, as far as they have not been taken
 * back since, with the moment the money went back. Oldest bill first.
 */
export async function owedNow(tx: Tx | PrismaClient): Promise<{ number: string; owes: number; since: Date }[]> {
  const returned = await tx.vyraBillEntry.findMany({ where: { kind: 'RETURNED' }, orderBy: { id: 'asc' }, select: { billId: true, granted: true, createdAt: true } })
  if (!returned.length) return []
  const numbers = new Map((await tx.vyraBill.findMany({ where: { id: { in: returned.map((r) => r.billId) } }, select: { id: true, number: true } })).map((b) => [b.id, b.number]))
  const out: { number: string; owes: number; since: Date }[] = []
  for (const r of returned) {
    const number = numbers.get(r.billId), first = (Array.isArray(r.granted) ? r.granted : []).reduce<number>((n, g) => n + ((g as { owes?: number } | null)?.owes ?? 0), 0)
    if (!number || first <= 0) continue
    // Compared here, exactly: a bill number can be the beginning of another, and a sign in it means nothing special.
    const since = (await tx.studioEntry.findMany({ where: { kind: 'REFUND', eventId: { startsWith: 'bill-' } }, select: { eventId: true, available: true } })).filter((x) => x.eventId.startsWith(`bill-${number}-back-`)).reduce((n, x) => n + x.available, 0)
    const owes = first + since
    if (owes > 0) out.push({ number, owes, since: r.createdAt })
  }
  return out
}

/** The first moment of this month in Zimbabwe (UTC+2, no summer time). */
function monthStart(now = new Date()): Date {
  const there = new Date(now.getTime() + 2 * 3600_000)
  return new Date(Date.UTC(there.getUTCFullYear(), there.getUTCMonth(), 1) - 2 * 3600_000)
}
async function usedThisMonth(tx: Tx): Promise<number> {
  const from = monthStart()
  const charged = await tx.studioEntry.aggregate({ where: { createdAt: { gte: from }, kind: 'CHARGE' }, _sum: { held: true } })
  // A charge undone counts against the month its charge was in: giving back for a photo of LAST month must not make
  // room under THIS month's limit (found by the separate check of checkpoint 24).
  const undone = await tx.studioEntry.findMany({ where: { createdAt: { gte: from }, kind: 'REVERSAL' }, select: { available: true, draftId: true, unit: true } })
  let back = 0
  for (const r of undone) {
    if (r.draftId === null || r.unit === null) { back += r.available; continue } // undone by a person at Vyra, for this month's books
    if (await tx.studioEntry.count({ where: { draftId: r.draftId, unit: r.unit, kind: 'CHARGE', createdAt: { gte: from } } })) back += r.available
  }
  return Math.max(0, 0 - (charged._sum.held ?? 0) - back)
}

type Posting = 'FUND' | 'REVERSAL'
/** Money that has really arrived, or a wrong charge undone. The same event counts once. Money paid back: `refundAgainst`. */
export const post = (db: PrismaClient, kind: Posting, credits: number, eventId: string, actor: string): Promise<{ repeated: boolean }> => db.$transaction((tx) => postIn(tx, kind, credits, eventId, actor))
export async function postIn(tx: Tx, kind: Posting, credits: number, eventId: string, actor: string): Promise<{ repeated: boolean }> {
  // Asked at run time too: the command line hands over what a person typed.
  if (kind !== 'FUND' && kind !== 'REVERSAL') throw new Error('Credits paid back in money must name the payment they pay back.')
  return line(tx, kind, credits, eventId, actor, async () => {
    if (kind !== 'REVERSAL') return
    // A charge undone by hand gives back what was charged, never more: it is no way to make credits.
    const [charged, undone] = await Promise.all([tx.studioEntry.aggregate({ where: { kind: 'CHARGE' }, _sum: { held: true } }), tx.studioEntry.aggregate({ where: { kind: 'REVERSAL' }, _sum: { available: true } })])
    const room = 0 - (charged._sum.held ?? 0) - (undone._sum.available ?? 0)
    if (credits > room) throw new Error(room > 0 ? `Only ${room} credits were charged and not given back yet. Nothing was changed.` : 'No credits were charged that were not given back already. Nothing was changed.')
  })
}
async function line(tx: Tx, kind: Posting | 'REFUND', credits: number, eventId: string, actor: string, allowed: (available: number) => Promise<void>): Promise<{ repeated: boolean }> {
  if (!Number.isInteger(credits) || credits <= 0) throw new Error('Credits must be a whole number above 0.')
  if (!eventId.trim()) throw new Error('A reference is needed, so the same payment is never counted twice.')
  const change = kind === 'REFUND' ? -credits : credits, now = await lock(tx)
  const before = await tx.studioEntry.findUnique({ where: { eventId } })
  if (before) {
    if (before.kind !== kind || before.available !== change) throw new Error('This reference was already used for something else.')
    return { repeated: true }
  }
  await allowed(now.available)
  if (now.available + change < 0) throw new Error(`There are not that many credits left to pay back: ${now.available} are there.`)
  await write(tx, { eventId, kind, available: change, held: 0, actor })
  return { repeated: false }
}
/**
 * Credits paid back in money, against the payment that bought them. `room` is asked once the balance is locked and says
 * how many credits of that payment are not paid back yet; it throws when the payment did not buy credits here. More
 * than that is refused, so all the refunds of one payment can never be more than it bought.
 */
export const refundAgainst = (tx: Tx, credits: number, eventId: string, actor: string, room: () => Promise<number>): Promise<{ repeated: boolean }> =>
  line(tx, 'REFUND', credits, eventId, actor, async () => {
    const left = await room()
    if (credits > left) throw new Error(left > 0 ? `Only ${left} credits of this payment are not paid back yet. Nothing was changed.` : 'All the credits of this payment were paid back already. Nothing was changed.')
  })
/** Takes back credits whose money went back, as far as they are not used or set aside; returns how many that was. */
export async function takeCreditsBack(tx: Tx, credits: number, eventId: string, actor: string): Promise<number> {
  const some = Math.min((await lock(tx)).available, credits)
  // Once for a bill (the name is unique), and never more than the bill's own credits.
  if (some > 0) await line(tx, 'REFUND', some, eventId, actor, async () => {})
  return some
}

async function hold(tx: Tx, now: Awaited<ReturnType<typeof lock>>, credits: number, e: Pick<Entry, 'eventId' | 'draftId' | 'unit' | 'actor'>): Promise<void> {
  if (now.available < credits) throw new WebsiteError(402, `This needs ${credits} credits and you have ${now.available}. Your photos are kept. Add credits, then try again.`)
  if (now.monthlyLimit !== null && (await usedThisMonth(tx)) + now.held + credits > now.monthlyLimit) {
    throw new WebsiteError(402, `This would go over your limit of ${now.monthlyLimit} credits a month. Your photos are kept. Change the limit, or try again next month.`)
  }
  await write(tx, { ...e, kind: 'HOLD', available: -credits, held: credits })
}

/** Sets the whole quote aside for a draft, once. Throws in the owner's words when there is not enough. */
export async function reserve(db: PrismaClient, draft: { id: number; imageMode: 'AI' | 'OWN' }, actor: string): Promise<void> {
  const eventId = `draft-${draft.id}-hold`
  if (await db.studioEntry.findUnique({ where: { eventId }, select: { id: true } })) return
  await db.$transaction(async (tx) => {
    const now = await lock(tx)
    if (await tx.studioEntry.findUnique({ where: { eventId }, select: { id: true } })) return
    await hold(tx, now, quote(draft.imageMode), { eventId, draftId: draft.id, actor })
  })
}

const heldFor = async (tx: Tx, draftId: number): Promise<number> => (await tx.studioEntry.aggregate({ where: { draftId }, _sum: { held: true } }))._sum.held ?? 0
const count = (tx: Tx, draftId: number, unit: Unit, kind: StudioEntryKind): Promise<number> => tx.studioEntry.count({ where: { draftId, unit, kind } })

/** Charges one delivered part from what was set aside, in the transaction that saves it. A free correction costs nothing. */
export async function charge(tx: Tx, draftId: number, unit: Unit, actor: string): Promise<void> {
  await lock(tx)
  const charged = await count(tx, draftId, unit, 'CHARGE')
  // The first making, and one more for each look that was set aside and not given back.
  const paidFor = 1 + (await count(tx, draftId, unit, 'HOLD')) - (await count(tx, draftId, unit, 'RELEASE'))
  const price = unitPrice(unit)
  if (charged >= paidFor || (await heldFor(tx, draftId)) < price) return
  await write(tx, { eventId: `draft-${draftId}-${unit}-${charged + 1}`, kind: 'CHARGE', available: 0, held: -price, draftId, unit, actor })
}

/** Gives back what is still set aside for a draft that is finished with. */
export async function release(tx: Tx, draftId: number, actor: string): Promise<number> {
  await lock(tx)
  const left = await heldFor(tx, draftId)
  if (left > 0) await write(tx, { eventId: `draft-${draftId}-release-${await tx.studioEntry.count({ where: { draftId } })}`, kind: 'RELEASE', available: left, held: -left, draftId, actor })
  return left
}

/** Credits set aside for "another look" at one photo that were not used: HOLDs for it, less those given back, less the looks delivered. */
async function looksWaiting(tx: Tx, draftId: number, unit: Unit): Promise<number> {
  const [holds, back, charged] = await Promise.all([count(tx, draftId, unit, 'HOLD'), count(tx, draftId, unit, 'RELEASE'), count(tx, draftId, unit, 'CHARGE')])
  return holds - back - Math.max(0, charged - 1)
}
/** Another look could not be made: what was set aside for it goes back at once. The first photo stays, at no further charge. */
export async function releaseLook(tx: Tx, draftId: number, unit: Unit, actor: string): Promise<number> {
  await lock(tx)
  if ((await looksWaiting(tx, draftId, unit)) <= 0 || (await heldFor(tx, draftId)) < PHOTO_CREDITS) return 0
  await write(tx, { eventId: `draft-${draftId}-${unit}-look-back-${(await count(tx, draftId, unit, 'RELEASE')) + 1}`, kind: 'RELEASE', available: PHOTO_CREDITS, held: -PHOTO_CREDITS, draftId, unit, actor })
  return PHOTO_CREDITS
}

/**
 * Called once, when a draft is finished or thrown away (Michael, 1 Jan 2027): a photo that was paid and is not there
 * any more (sent back as Vyra's mistake and never made again, or replaced by a look that failed with no first photo to
 * put back) is not paid: 25 credits come back for each such photo, once. `gone` are the slots with no usable photo.
 */
export async function undoUncorrected(tx: Tx, draftId: number, gone: number[], actor: string): Promise<number> {
  await lock(tx)
  let back = 0
  for (const slot of gone) {
    const unit = `photo-${slot}` as Unit
    const [charged, undone] = await Promise.all([count(tx, draftId, unit, 'CHARGE'), count(tx, draftId, unit, 'REVERSAL')])
    if (charged < 1 || undone > 0) continue // never paid, or given back already: never twice for one photo
    await write(tx, { eventId: `draft-${draftId}-${unit}-not-there`, kind: 'REVERSAL', available: PHOTO_CREDITS, held: 0, draftId, unit, actor })
    back += PHOTO_CREDITS
  }
  return back
}

/**
 * Making a delivered photo again. Vyra's own mistake is corrected free, each time; another look is a new quote the owner agrees to.
 * The journal keeps them apart: FREE_REDO for a correction, a HOLD with the photo's name for another look.
 */
export async function redo(tx: Tx, draftId: number, unit: Unit, reason: Reason, agreed: boolean, actor: string): Promise<void> {
  const now = await lock(tx)
  if (!(await count(tx, draftId, unit, 'CHARGE'))) return // never delivered: it is still in the first quote
  if (reason === 'error') {
    const before = await count(tx, draftId, unit, 'FREE_REDO')
    if (before >= FREE_BEFORE_REVIEW) throw new WebsiteError(409, `We corrected this photo ${before} times and it is still not right. You were not charged for that. Please tell Vyra: a person needs to look at it.`, { review: true })
    return write(tx, { eventId: `draft-${draftId}-${unit}-free-${before + 1}`, kind: 'FREE_REDO', available: 0, held: 0, draftId, unit, actor })
  }
  if (!agreed) throw new WebsiteError(409, `Another look is new work. It uses ${PHOTO_CREDITS} credits.`, { credits: PHOTO_CREDITS })
  await hold(tx, now, PHOTO_CREDITS, { eventId: `draft-${draftId}-${unit}-hold-${(await count(tx, draftId, unit, 'HOLD')) + 1}`, draftId, unit, actor })
}

/** Vyra's own number, for the owner's screens. */
export const vyraContact = (): string | null => (process.env.VYRA_SUPPORT_WHATSAPP ?? '').replace(/\D/g, '') || null

export async function readBalance(db: PrismaClient): Promise<StudioBalance> {
  const [off, account, used, rows] = await db.$transaction(async (tx) => [
    await studioIsOff(tx), await tx.studioAccount.findUniqueOrThrow({ where: { id: 1 } }), await usedThisMonth(tx), await tx.studioEntry.findMany({ orderBy: { id: 'desc' }, take: 20 }),
  ] as const, { isolationLevel: 'RepeatableRead' })
  const [agreed, request] = await Promise.all([hasAgreed(db, STUDIO, studioAgreement), openRequest(db)])
  return {
    agreement: agreed ? null : studioAgreement, request, contact: vyraContact(),
    available: account.available, held: account.held, monthlyLimit: account.monthlyLimit, usedThisMonth: used, sample: sampleAi(), off,
    recent: rows.map((r) => ({ id: r.id, kind: r.kind, credits: Math.abs(r.available || r.held), unit: r.unit, draftId: r.draftId, at: r.createdAt.toISOString() })),
  }
}

export async function setMonthlyLimit(db: PrismaClient, monthlyLimit: number | null): Promise<void> {
  await db.studioAccount.update({ where: { id: 1 }, data: { monthlyLimit } })
}

/** The balance worked out again from the journal alone. */
export async function replay(db: PrismaClient | Tx): Promise<{ available: number; held: number }> {
  const { _sum } = await db.studioEntry.aggregate({ _sum: { available: true, held: true } })
  return { available: _sum.available ?? 0, held: _sum.held ?? 0 }
}
