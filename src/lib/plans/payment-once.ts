// ZP-1556 / ZP-992: one payment counts once for the whole business (this database): for any of its websites or for credits,
// paying a bill (bills.ts) or written down by hand (service.ts, server/studio-credits.ts), however its number is typed.
// "MP 12", "mp12" and " Mp  12 " are one payment. Lines written before this rule keep their reference exactly as it was
// typed (the journal is never rewritten), so every comparison here tidies the stored side too.
import type { Prisma, PrismaClient } from '@prisma/client'
import { postIn, refundAgainst } from '@/lib/studio/credits'

type Tx = Prisma.TransactionClient
/** Digits of any script as 0 to 9, and the Cyrillic and Greek capitals that look like Latin ones as those. */
const ALIKE: Record<string, string> = { 'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'К': 'K', 'М': 'M', 'О': 'O', 'Р': 'P', 'Т': 'T', 'Х': 'X', 'У': 'Y', 'І': 'I', 'Ј': 'J', 'Ѕ': 'S', 'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Υ': 'Y', 'Χ': 'X' }
const plain = (text: string): string => text.normalize('NFKC').toUpperCase().replace(/\p{Nd}/gu, (d) => { let zero = d.codePointAt(0)!; while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--; return String(d.codePointAt(0)! - zero) }).replace(/[\u0370-\u04FF]/g, (c) => ALIKE[c] ?? c)
/**
 * A payment's number as it is compared: its letters and digits only, in capitals. "MP 12", "mp-12", "MP12." and "Mp.12"
 * are one payment: spaces, dashes, dots and other signs are how a person typed it, not part of the number. Digits of
 * another script and letters that only look Latin are read as what they look like. NOT the same: "MP0012" and "MP12"
 * (another number), "Ref MP12" and "MP12" (a word more).
 */
/**
 * A receipt description as it is compared with another (payment-claims.ts). Two texts are one receipt when they differ
 * only in how they were typed: capitals, spaces, signs, accents, the script of a digit, and letters that look like
 * another letter or digit (O and 0; I, l and 1). A dot, comma, slash, colon or dash BETWEEN two digits is kept (a comma
 * as a dot), so 150 and 1.50, or 1/12 and 11/2, are different. It cannot know that two different texts are two receipts.
 */
export const receiptKey = (text: string): string => plain(text.normalize('NFKD').replace(/\p{M}/gu, '')).replace(/[\u04C0\u04CF|]/g, 'I')
  .replace(/(?<=\d)\s*([.,/:-])\s*(?=\d)/g, (_, sign: string) => (sign === ',' ? '\u0001.' : `\u0001${sign}`)).replace(/[^\p{L}\p{N}\u0001./:-]/gu, '').replace(/(?<!\u0001)[./:-]/g, '').replace(/\u0001/g, '')
  .replace(/O/g, '0').replace(/[IL]/g, '1')
export const tidyReference = (r: string): string => plain(r).replace(/[^\p{L}\p{N}]/gu, '')
/** Before the money is counted, as the last thing in the same step: is every hold on this payment still there? */
export type StillHeld = () => Promise<void>
/** Held until the transaction ends: two people who write down the same payment at the same moment go one after the other. */
export const onePayment = async (tx: Tx, reference: string): Promise<void> => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(1677, hashtext(${tidyReference(reference)}))` }
/**
 * Where money goes, as far as a program can tell from how an account was written on a bill: all the digits in it.
 * Two accounts are taken as THE SAME when the digits of one (without zeros in front) are found inside the digits of the
 * other: "000111", "CBZ 000111", "6101 000111", "000111 branch 6101", "077 000 0000" and "+263 77 000 0000". This errs
 * on the side of refusing: two accounts that really are two can look the same (one number inside the other); they are
 * then refused, which a person can see and sort out. An account written with other digits cannot be seen as the same.
 * With no digit at all, its letters are compared.
 */
export const destinationOf = (to: string, _holder = ''): string => { const d = plain(to).replace(/\D/g, ''); return d ? d : `=${plain(to).replace(/[^\p{L}]/gu, '')}` }
export const sameDestination = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return false
  if (a === b) return true
  if (a.startsWith('=') || b.startsWith('=') || a.startsWith('?') || b.startsWith('?')) return false
  const tail = (x: string) => x.replace(/^0+/, ''), [s, l] = a.length <= b.length ? [a, b] : [b, a]
  // The whole shorter number inside the longer one; or without its zeros in front (a country code replaces the 0); a
  // number of fewer than five digits must be the whole of the other.
  return (s.length >= 5 && l.includes(s)) || (tail(s).length >= 5 && l.includes(tail(s))) || tail(l) === tail(s)
}
export interface BillUse { number: string; account: string; destination: string }
/**
 * The bills here that a payment with this number paid, with the destination as it was printed on each bill (so an account
 * that was renamed later is still the same place). Used across businesses (server/payment-claims.ts).
 */
export const billUses = async (tx: Tx, reference: string): Promise<BillUse[]> => (await tx.vyraBillEntry.findMany({ where: { kind: 'PAID' }, orderBy: { id: 'asc' }, select: { reference: true, paidTo: true, bill: { select: { number: true, payTo: true } } } })).filter((e) => tidyReference(e.reference ?? '') === tidyReference(reference)).map((e) => {
  const a = (e.bill.payTo as unknown as { id: string; to: string; holder: string }[]).find((x) => x.id === e.paidTo)
  return { number: e.bill.number, account: e.paidTo ?? '', destination: a ? destinationOf(a.to, a.holder) : `?${e.paidTo ?? ''}` }
})
/** The bill this payment paid, if any. */
export const billPaidBy = async (tx: Tx, reference: string): Promise<string | null> => (await billUses(tx, reference))[0]?.number ?? null

export interface HandUse { plans: { id: number; service: string; kind: string; paidUntil: Date | null; note: string | null }[]; fund: { eventId: string; credits: number } | null }
/** Where this payment was written down by hand before: plan lines of any website, and credits. Old, untidy references count. */
export async function byHand(tx: Tx, reference: string): Promise<HandUse> {
  // Compared here, not in the database, so that a stored reference is tidied by exactly the same rule as a typed one (the
  // database's idea of a space or a capital letter is not quite JavaScript's). A business's journal of payments is short.
  const ref = tidyReference(reference)
  const plans = (await tx.servicePlanChange.findMany({ where: { reference: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, service: true, kind: true, paidUntil: true, note: true, reference: true } })).filter((p) => tidyReference(p.reference!) === ref)
  const funds = (await tx.studioEntry.findMany({ where: { kind: 'FUND', eventId: { startsWith: 'fund-', mode: 'insensitive' } }, orderBy: { id: 'asc' }, select: { eventId: true, available: true } })).filter((e) => tidyReference(e.eventId.slice(5)) === ref).map((e) => ({ eventId: e.eventId, credits: e.available }))
  return { plans, fund: funds[0] ?? null }
}

/** Credits for money somebody has checked, without a bill. The same again is harmless; a payment used elsewhere is refused. */
export const fundByHand = (db: PrismaClient, credits: number, reference: string, actor: string, stillHeld?: StillHeld): Promise<{ repeated: boolean }> => db.$transaction(async (tx) => {
  if (tidyReference(reference).length < 1) throw new Error('A reference is needed, so the same payment is never counted twice.')
  await onePayment(tx, reference)
  const bill = await billPaidBy(tx, reference)
  if (bill) throw new Error(`This payment already paid bill ${bill}. Nothing was changed.`)
  const used = await byHand(tx, reference)
  if (used.plans.length) throw new Error('This payment number was already used for a website of this business. Nothing was changed.')
  // The earlier line keeps its own name, so the journal says "the same again" or "used for something else" about that line.
  const done = await postIn(tx, 'FUND', credits, used.fund?.eventId ?? `fund-${tidyReference(reference)}`, actor)
  await stillHeld?.()
  return done
})

/** The name in the journal of one refund of by-hand credits: the payment it pays back, and the refund's own number if it has one. */
// A part has a beginning of its own, so that a line written before 2 January 2027 as `refund-<whatever was typed>` (which may
// hold any sign) is always read whole, as a payment's number.
const PART = 'part-refund-'
const refundName = (payment: string, own: string | null): string => (own ? `${PART}${payment}~${own}` : `refund-${payment}`)
/** Refunds written against by-hand credits: which payment each pays back, its own number (or null), and how many credits. */
export async function handRefunds(tx: Tx | PrismaClient): Promise<{ eventId: string; payment: string; own: string | null; credits: number }[]> {
  const rows = await tx.studioEntry.findMany({ where: { kind: 'REFUND', OR: [{ eventId: { startsWith: 'refund-', mode: 'insensitive' } }, { eventId: { startsWith: PART } }] }, orderBy: { id: 'asc' }, select: { eventId: true, available: true } })
  return rows.map((r) => {
    if (!r.eventId.startsWith(PART)) return { eventId: r.eventId, payment: tidyReference(r.eventId.slice(7)), own: null, credits: 0 - r.available }
    const rest = r.eventId.slice(PART.length), cut = rest.indexOf('~')
    return { eventId: r.eventId, payment: tidyReference(rest.slice(0, cut)), own: tidyReference(rest.slice(cut + 1)), credits: 0 - r.available }
  })
}
/**
 * Credits bought by hand are paid back in money (ZP-1666, checkpoint 25). The refund names the payment that bought the
 * credits; a payment that bought none here is refused. All refunds of one payment together are never more than it
 * bought. A part refund carries the number of the money sent back (`own`), so that a second part can be told from the
 * first written again: the same again changes nothing, and one refund number pays back one payment only.
 */
export const refundByHand = (db: PrismaClient, credits: number, reference: string, own: string | null, actor: string): Promise<{ repeated: boolean; left: number }> => db.$transaction(async (tx) => {
  const payment = tidyReference(reference), mine = own === null ? null : tidyReference(own)
  if (payment.length < 1) throw new Error('Write the number of the payment that is paid back.')
  if (mine !== null && mine.length < 1) throw new Error('The number of the refund has no letter or digit in it.')
  await onePayment(tx, reference)
  const used = await byHand(tx, reference)
  if (!used.fund) {
    const bill = await billPaidBy(tx, reference)
    throw new Error(bill ? `Payment ${payment} paid bill ${bill}. Money of a bill goes back with: server/bills.ts <business> returned ${bill} <why> <who>. Nothing was changed.` : `No credits were bought by hand with payment ${payment} at this business. Nothing was changed.`)
  }
  const fund = used.fund
  let left = 0
  const done = await refundAgainst(tx, credits, refundName(payment, mine), actor, async () => {
    const all = await handRefunds(tx)
    const other = mine === null ? undefined : all.find((r) => r.own === mine && r.payment !== payment)
    if (other) throw new Error(`Refund ${mine} already pays back payment ${other.payment}. Nothing was changed.`)
    const back = all.filter((r) => r.payment === payment).reduce((n, r) => n + r.credits, 0)
    if (mine === null && back > 0) throw new Error(`Payment ${payment} bought ${fund.credits} credits and ${back} were paid back already. A further part needs the number of the money sent back: refund <credits> <payment number> <who> <refund number>. Nothing was changed.`)
    left = fund.credits - back
    return left
  })
  const back = (await handRefunds(tx)).filter((r) => r.payment === payment).reduce((n, r) => n + r.credits, 0)
  return { ...done, left: fund.credits - back }
})
