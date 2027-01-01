// ZP-1556 / ZP-992: one payment counts once for the whole business (this database): for any of its websites or for credits,
// paying a bill (bills.ts) or written down by hand (service.ts, server/studio-credits.ts), however its number is typed.
// "MP 12", "mp12" and " Mp  12 " are one payment. Lines written before this rule keep their reference exactly as it was
// typed (the journal is never rewritten), so every comparison here tidies the stored side too.
import type { Prisma, PrismaClient } from '@prisma/client'
import { postIn } from '@/lib/studio/credits'

type Tx = Prisma.TransactionClient
/**
 * A payment's number as it is compared: its letters and digits only, in capitals. "MP 12", "mp-12", "MP12." and "Mp.12"
 * are one payment: spaces, dashes, dots and other signs are how a person typed it, not part of the number.
 */
export const tidyReference = (r: string): string => r.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase()
/** Before the money is counted, as the last thing in the same step: is every hold on this payment still there? */
export type StillHeld = () => Promise<void>
/** Held until the transaction ends: two people who write down the same payment at the same moment go one after the other. */
export const onePayment = async (tx: Tx, reference: string): Promise<void> => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(1677, hashtext(${tidyReference(reference)}))` }
/**
 * Where money really goes, so that two names for one place are one account. Only the digits of the account's number
 * count (its name, the holder's name and words like a bank's name are how somebody wrote it), and a number that ends with
 * the other one is the same number ("000111" and "CBZ 000111", "077 000 0000" and "+263 77 000 0000" without its 0).
 * An account without six digits is compared by its letters and digits.
 */
export const destinationOf = (to: string, _holder = ''): string => { const d = to.replace(/\D/g, ''); return d.length >= 6 ? d : `=${to.toLowerCase().replace(/[^a-z0-9]/g, '')}` }
export const sameDestination = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return false
  if (a === b) return true
  if (a.startsWith('=') || b.startsWith('=') || a.startsWith('?') || b.startsWith('?')) return false
  const tail = (x: string) => x.replace(/^0+/, ''), [s, l] = tail(a).length <= tail(b).length ? [tail(a), tail(b)] : [tail(b), tail(a)]
  return s.length >= 6 && l.length - s.length <= 4 && l.endsWith(s)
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
