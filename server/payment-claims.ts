// ZP-1676 / ZP-992 / ZP-1556: one payment cannot switch on two businesses. Each business has its own database, so no single
// database can see this. Every command that writes down money (server/bills.ts paid, server/plans.ts paid,
// server/studio-credits.ts fund) goes through `claimPayment`:
//  1. it takes a lock for the payment's number in EVERY business's database, always in the same order (by business id), so
//     two people who claim one payment at the same moment go one after the other, and never wait for each other in a ring;
//  2. while it holds them, it asks every OTHER business whether that payment was counted there;
//  3. only then does the business's own work run (which refuses a second use inside the business, payment-once.ts).
// What is the same payment: the same number (spaces and capital letters do not matter) into the same account. A bill names
// its account. A line written by hand names none, so by hand the number alone decides: nobody can say it was another payment.
// A business that cannot be read stops everything: it is not known whether the payment was used there.
import { PrismaClient } from '@prisma/client'
import { billAccounts, byHand, tidyReference } from '../src/lib/plans/payment-once'
import type { DirectoryEntry } from './directory'

/** Another class of lock than the one each business uses inside (1677), so the two never wait for each other. */
const ACROSS = 1678
const HOLD_MS = 120_000

export class Claimed extends Error {}

/**
 * `account`: where the money arrived, or null when it is written down by hand. `work` runs while no other claim of this
 * payment can run anywhere. Throws `Claimed` when another business already has it; nothing was changed then.
 */
export async function claimPayment<T>(businesses: DirectoryEntry[], own: string, reference: string, account: string | null, work: () => Promise<T>): Promise<T> {
  const ref = tidyReference(reference), inOrder = [...businesses].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const next = async (i: number): Promise<T> => {
    if (i === inOrder.length) return work()
    const b = inOrder[i], db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    let reached = false
    try {
      return await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACROSS}::int, hashtext(${ref}))`
        if (b.id !== own) {
          const accounts = await billAccounts(tx, ref)
          if (accounts.length && (account === null || accounts.includes(account))) throw new Claimed(`Payment ${ref} already paid a bill of ${b.id}. Nothing was switched on.`)
          const hand = await byHand(tx, ref)
          if (hand.plans.length || hand.fund) throw new Claimed(`Payment ${ref} was written down by hand at ${b.id}. Nobody can say that this is another payment. Nothing was switched on.`)
        }
        reached = true
        return await next(i + 1)
      }, { timeout: HOLD_MS, maxWait: 30_000 })
    } catch (error) {
      // An error from further in (the work itself, or a later business) is passed on as it is.
      if (reached || error instanceof Claimed) throw error
      throw new Claimed(`${b.id} could not be read, so it is not known whether this payment was used there. Nothing was switched on.`)
    } finally { await db.$disconnect() }
  }
  return next(0)
}
