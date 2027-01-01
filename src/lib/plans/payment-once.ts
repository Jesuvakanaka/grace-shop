// ZP-1556 / ZP-992: one payment counts once for the whole business (this database): for any of its websites or for credits,
// paying a bill (bills.ts) or written down by hand (service.ts, server/studio-credits.ts), however its number is typed.
// "MP 12", "mp12" and " Mp  12 " are one payment. Lines written before this rule keep their reference exactly as it was
// typed (the journal is never rewritten), so every comparison here tidies the stored side too.
import type { Prisma, PrismaClient } from '@prisma/client'
import { postIn } from '@/lib/studio/credits'

type Tx = Prisma.TransactionClient
/** A payment's number as it is compared: no spaces, capital letters. */
export const tidyReference = (r: string): string => r.replace(/\s+/g, '').toUpperCase()
/** Held until the transaction ends: two people who write down the same payment at the same moment go one after the other. */
export const onePayment = async (tx: Tx, reference: string): Promise<void> => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(1677, hashtext(${tidyReference(reference)}))` }
/** Where money really goes: two names for one destination are one account. Letters and digits only, capitals ignored. */
export const destinationOf = (to: string, holder = ''): string => `${to.toLowerCase().replace(/[^a-z0-9]/g, '')}|${holder.toLowerCase().replace(/[^a-z0-9]/g, '')}`
export interface BillUse { number: string; account: string; destination: string }
/**
 * The bills here that a payment with this number paid, with the destination as it was printed on each bill (so an account
 * that was renamed later is still the same place). Used across businesses (server/payment-claims.ts).
 */
export const billUses = async (tx: Tx, reference: string): Promise<BillUse[]> => (await tx.vyraBillEntry.findMany({ where: { kind: 'PAID', reference: tidyReference(reference) }, select: { paidTo: true, bill: { select: { number: true, payTo: true } } } })).map((e) => {
  const a = (e.bill.payTo as unknown as { id: string; to: string; holder: string }[]).find((x) => x.id === e.paidTo)
  return { number: e.bill.number, account: e.paidTo ?? '', destination: a ? destinationOf(a.to, a.holder) : `?${e.paidTo ?? ''}` }
})
/** The bill this payment paid, if any. */
export const billPaidBy = async (tx: Tx, reference: string): Promise<string | null> => (await tx.vyraBillEntry.findFirst({ where: { kind: 'PAID', reference: tidyReference(reference) }, select: { bill: { select: { number: true } } } }))?.bill.number ?? null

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
export const fundByHand = (db: PrismaClient, credits: number, reference: string, actor: string): Promise<{ repeated: boolean }> => db.$transaction(async (tx) => {
  if (tidyReference(reference).length < 1) throw new Error('A reference is needed, so the same payment is never counted twice.')
  await onePayment(tx, reference)
  const bill = await billPaidBy(tx, reference)
  if (bill) throw new Error(`This payment already paid bill ${bill}. Nothing was changed.`)
  const used = await byHand(tx, reference)
  if (used.plans.length) throw new Error('This payment number was already used for a website of this business. Nothing was changed.')
  // The earlier line keeps its own name, so the journal says "the same again" or "used for something else" about that line.
  return postIn(tx, 'FUND', credits, used.fund?.eventId ?? `fund-${tidyReference(reference)}`, actor)
})
