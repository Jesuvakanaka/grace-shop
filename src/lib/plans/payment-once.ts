// ZP-1556: one payment counts once, whoever writes it down and for whatever: a bill (bills.ts) or by hand (service.ts).
import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient
/** A payment's number as it is compared: no spaces, capital letters. */
export const tidyReference = (r: string): string => r.replace(/\s+/g, '').toUpperCase()
/** Held until the transaction ends: two people who write down the same payment at the same moment go one after the other. */
export const onePayment = async (tx: Tx, reference: string): Promise<void> => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(1677, hashtext(${tidyReference(reference)}))` }
/** The bill this payment paid, if any. */
export const billPaidBy = async (tx: Tx, reference: string): Promise<string | null> => (await tx.vyraBillEntry.findFirst({ where: { kind: 'PAID', reference: tidyReference(reference) }, select: { bill: { select: { number: true } } } }))?.bill.number ?? null
