// ZP-1676 / ZP-992 / ZP-1556: one payment cannot switch on two businesses. Each business has its own database, so no single
// database can see this. Every command that writes down money (server/bills.ts paid, server/plans.ts paid,
// server/studio-credits.ts fund) goes through `claimPayment`:
//  1. it takes a lock for the payment's number in EVERY business's database, always in the same order (by business id), so
//     two people who claim one payment at the same moment go one after the other, and never wait for each other in a ring;
//  2. while it holds them, it asks every OTHER business whether that payment was counted there;
//  3. only then does the business's own work run (which refuses a second use inside the business, payment-once.ts).
// What is the same payment (Michael, 1 Jan 2027): the same number, spaces and capital letters aside.
//  - Counted at another business into the same destination (whatever the account is called there, or was called when the
//    bill was printed): refused. Nothing lifts this.
//  - Counted at another business into another destination, or written down by hand on either side: HELD. A person at Vyra
//    who has seen two different receipts writes that down (`reviewDistinct`, server/bills.ts <business> distinct ...), for
//    exactly what was counted there; then the claim goes through. A later, third use is held again.
// A business that cannot be read stops everything: it is not known whether the payment was used there.
import { PrismaClient } from '@prisma/client'
import { billUses, byHand, tidyReference } from '../src/lib/plans/payment-once'
import type { DirectoryEntry } from './directory'

/** Another class of lock than the one each business uses inside (1677), so the two never wait for each other. */
const ACROSS = 1678
/**
 * How long the holds are kept while this program lives. Far longer than any wait: a hold that ended while the work was
 * stuck (somebody has the bill open elsewhere) would let the next claim pass beside it. A program that is stopped lets go
 * at once, because its connections end.
 */
const KEEP_MS = 3_600_000
/** How long one claim may wait before its work begins. VYRA_CLAIM_SECONDS shortens it for tests. */
const holdMs = () => { const n = Number(process.env.VYRA_CLAIM_SECONDS ?? 120); return (n > 0 ? n : 120) * 1000 }

export class Claimed extends Error {}

const open = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [] })
interface Use { key: string; words: string; destination: string | null }
/** Everything a payment with this number was counted for in one business. */
async function usesOf(tx: Parameters<typeof byHand>[0], ref: string): Promise<Use[]> {
  const hand = await byHand(tx, ref)
  return [
    ...(await billUses(tx, ref)).map((u) => ({ key: `bill:${u.number}`, words: `bill ${u.number}`, destination: u.destination })),
    ...hand.plans.map((p) => ({ key: `plan:${p.id}`, words: 'a website, written down by hand', destination: null })),
    ...(hand.fund ? [{ key: `fund:${hand.fund.eventId}`, words: 'credits, written down by hand', destination: null }] : []),
  ]
}

/**
 * `destination`: where the money arrived (payment-once.ts `destinationOf`), or null when it is written down by hand. `work`
 * runs while no other claim of this payment can run anywhere. Throws `Claimed` when another business has it and it is the
 * same money, or when nobody has yet shown that it is other money; nothing was changed then.
 */
export async function claimPayment<T>(businesses: DirectoryEntry[], own: string, reference: string, destination: string | null, work: () => Promise<T>): Promise<T> {
  const ref = tidyReference(reference), inOrder = [...businesses].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), HOLD_MS = holdMs()
  const mine = businesses.find((b) => b.id === own)
  if (!mine) throw new Claimed(`There is no business ${own}.`)
  // Reviews are only ever added, so reading them before the locks can at worst hold a claim that a review has just freed.
  const ownDb = open(mine.databaseUrl)
  const reviewed = new Set((await ownDb.paymentReview.findMany({ where: { reference: ref }, select: { business: true, use: true } }).catch(() => { throw new Claimed(`${own} could not be read. Nothing was switched on.`) }).finally(() => ownDb.$disconnect())).map((r) => `${r.business}\n${r.use}`))
  // Each hold ends by itself when its time is up (so a stopped program keeps nobody out). The work must therefore never
  // begin late: if a hold ran out while the work was still going, the next person's claim could pass beside it. So the work
  // begins only while every hold is alive and enough time is left for it; otherwise nothing is done and the person tries again.
  const started = Date.now(), room = Math.min(45_000, HOLD_MS / 2), alive: (() => Promise<unknown>)[] = []
  const next = async (i: number): Promise<T> => {
    if (i === inOrder.length) {
      if (Date.now() - started > HOLD_MS - room) throw new Claimed('This took too long, so it was stopped before anything was switched on. Try again.')
      for (const ping of alive) await ping().catch(() => { throw new Claimed('This took too long, so it was stopped before anything was switched on. Try again.') })
      if (Date.now() - started > HOLD_MS - room) throw new Claimed('This took too long, so it was stopped before anything was switched on. Try again.')
      return work()
    }
    const b = inOrder[i], db = open(b.databaseUrl)
    let reached = false
    try {
      return await db.$transaction(async (tx) => {
        // The database itself stops the wait when the time for beginning the work is over (the program's own clock cannot
        // interrupt a wait inside the database).
        const left = Math.max(1, Math.floor(HOLD_MS - room - (Date.now() - started)))
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${left}`)
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACROSS}::int, hashtext(${ref}))`.catch((e: unknown) => { throw /55P03|lock timeout/i.test(String((e as { message?: string })?.message ?? e)) ? new Claimed(`Somebody else is busy with payment ${ref}. This took too long, so it was stopped before anything was switched on. Try again.`) : e })
        await tx.$executeRawUnsafe('SET LOCAL lock_timeout = 0')
        if (b.id !== own) {
          for (const u of await usesOf(tx, ref)) {
            if (destination !== null && u.destination === destination) throw new Claimed(`Payment ${ref} already paid ${u.words} of ${b.id}, into the same account. Nothing was switched on.`)
            if (!reviewed.has(`${b.id}\n${u.key}`)) throw new Claimed(`Payment ${ref} was already counted at ${b.id} (${u.words}). It is HELD until two different receipts are seen: then write "server/bills.ts ${own} distinct ${ref} ${b.id} <this receipt> <their receipt> <who>". Nothing was switched on.`)
          }
        }
        reached = true
        alive.push(() => tx.$queryRaw`SELECT 1`)
        return await next(i + 1)
      }, { timeout: KEEP_MS, maxWait: Math.min(30_000, HOLD_MS) })
    } catch (error) {
      // An error from further in (the work itself, or a later business) is passed on as it is.
      if (reached || error instanceof Claimed) throw error
      throw new Claimed(`${b.id} could not be read, so it is not known whether this payment was used there. Nothing was switched on.`)
    } finally { await db.$disconnect() }
  }
  return next(0)
}

/**
 * A person at Vyra has seen two different receipts: the one this business shows and the one the other business's payment
 * was counted for. Written in this business's own database, for exactly the uses found there now. Refused when the other
 * business has not counted this number (there is nothing to review) and when the two receipts are described alike.
 */
export async function reviewDistinct(businesses: DirectoryEntry[], own: string, reference: string, other: string, ownReceipt: string, otherReceipt: string, reviewer: string): Promise<{ uses: string[]; repeated: boolean }> {
  const ref = tidyReference(reference), mine = businesses.find((b) => b.id === own), theirs = businesses.find((b) => b.id === other)
  const tidy = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!mine || !theirs || own === other) throw new Claimed('Name this business and the other business.')
  if (ref.length < 4 || !reviewer.trim()) throw new Claimed('Write the number of the payment and who looked.')
  if (tidy(ownReceipt).length < 8 || tidy(otherReceipt).length < 8) throw new Claimed('Describe each receipt: where it came from, its day and its amount.')
  if (tidy(ownReceipt) === tidy(otherReceipt)) throw new Claimed('These are the same receipt twice. Two different receipts are needed.')
  const theirDb = open(theirs.databaseUrl), ownDb = open(mine.databaseUrl)
  try {
    const uses = await theirDb.$transaction((tx) => usesOf(tx, ref)).catch(() => { throw new Claimed(`${other} could not be read.`) })
    if (!uses.length) throw new Claimed(`${other} has not counted payment ${ref}. There is nothing to review.`)
    let added = 0
    for (const u of uses) added += (await ownDb.paymentReview.createMany({ data: [{ reference: ref, business: other, use: u.key, ownReceipt: ownReceipt.trim().slice(0, 300), otherReceipt: otherReceipt.trim().slice(0, 300), reviewer: reviewer.trim().slice(0, 80) }], skipDuplicates: true })).count
    return { uses: uses.map((u) => u.words), repeated: added === 0 }
  } finally { await theirDb.$disconnect(); await ownDb.$disconnect() }
}

/** The reviews written in one business, for the check. */
export const reviewsOf = async (db: PrismaClient): Promise<{ reference: string; business: string; reviewer: string }[]> => db.paymentReview.findMany({ select: { reference: true, business: true, reviewer: true } })
