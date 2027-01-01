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
import { keepsHolds, saysPooled, SHARED } from '../src/lib/session-hold'
import { PrismaClient } from '@prisma/client'
import { billUses, byHand, sameDestination, tidyReference, type StillHeld, receiptKey } from '../src/lib/plans/payment-once'
import type { DirectoryEntry } from './directory'

/** Another class of lock than the one each business uses inside (1677), so the two never wait for each other. */
const ACROSS = 1678
/** How long one claim may wait before its work begins. VYRA_CLAIM_SECONDS shortens it for tests. */
/** How often a hold says a word while it waits for the work. VYRA_TURN_PING_SECONDS shortens it for tests. */
export const pingMs = () => { const n = Number(process.env.VYRA_TURN_PING_SECONDS ?? 20); return (n > 0 ? n : 20) * 1000 }
const holdMs = () => { const n = Number(process.env.VYRA_CLAIM_SECONDS ?? 120); return (n > 0 ? n : 120) * 1000 }

export class Claimed extends Error {}
const RECEIPT_MOST = 300

const open = (url: string) => new PrismaClient({ datasources: { db: { url } }, log: [] })
/** One connection and no other: a hold taken on it stays on it, and is gone when it is. */
const single = (url: string) => { const u = new URL(url); u.searchParams.set('connection_limit', '1'); return open(u.toString()) }
interface Use { key: string; words: string; destination: string | null }
/** Everything a payment with this number was counted for in one business. */
async function usesOf(tx: Parameters<typeof byHand>[0] | PrismaClient, ref: string): Promise<Use[]> {
  const hand = await byHand(tx as Parameters<typeof byHand>[0], ref)
  return [
    ...(await billUses(tx as Parameters<typeof byHand>[0], ref)).map((u) => ({ key: `bill:${u.number}`, words: `bill ${u.number}`, destination: u.destination })),
    ...hand.plans.map((p) => ({ key: `plan:${p.id}`, words: 'a website, written down by hand', destination: null })),
    ...(hand.fund ? [{ key: `fund:${hand.fund.eventId}`, words: 'credits, written down by hand', destination: null }] : []),
  ]
}

/**
 * `destination`: where the money arrived (payment-once.ts `destinationOf`), or null when it is written down by hand. `work`
 * runs while no other claim of this payment can run anywhere; it is given `stillHeld`, which it calls as the last thing
 * before its own step is kept. Throws `Claimed` when another business has it and it is the same money, or when nobody has
 * yet shown that it is other money; nothing was changed then.
 *
 * The holds: one connection to each business's database, each holding the payment's number for as long as the connection
 * lives (not a transaction left open: a database set to end idle transactions would end the hold in the middle). A
 * program that is stopped lets go at once. If a connection is lost while the work runs, `stillHeld` sees that the hold is
 * no longer this connection's and the work is undone before it is kept.
 */
export async function claimPayment<T>(businesses: DirectoryEntry[], own: string, reference: string, destination: string | null, work: (stillHeld: StillHeld) => Promise<T>): Promise<T> {
  const ref = tidyReference(reference), inOrder = [...businesses].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), HOLD_MS = holdMs()
  const mine = businesses.find((b) => b.id === own)
  if (!mine) throw new Claimed(`There is no business ${own}.`)
  if (!ref) throw new Claimed('Write the number of the payment.')
  // Reviews are only ever added, so reading them before the holds can at worst hold a claim that a review has just freed.
  const ownDb = open(mine.databaseUrl)
  const started = Date.now(), room = Math.min(45_000, HOLD_MS / 2)
  const LATE = 'This took too long, so it was stopped before anything was switched on. Try again.'
  // Read with a limit of its own (something may have the table), and compared as numbers are compared today, so a review
  // written when a dash still counted is found.
  const slow = new Promise<never>((_, no) => setTimeout(() => no(new Claimed(LATE)), HOLD_MS - room).unref())
  const reviewed = new Set((await Promise.race([ownDb.paymentReview.findMany({ select: { reference: true, business: true, use: true } }), slow]).catch((e: unknown) => { throw e instanceof Claimed ? e : new Claimed(`${own} could not be read, or its database is not brought up to date. Nothing was switched on.`) }).finally(() => { void ownDb.$disconnect().catch(() => {}) })).filter((r) => tidyReference(r.reference) === ref).map((r) => `${r.business}\n${r.use}`))
  const holds: { id: string; db: PrismaClient }[] = []
  let quiet: NodeJS.Timeout | undefined
  const stillHeld: StillHeld = async () => {
    for (const h of holds) {
      const n = await h.db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND classid = ${ACROSS}::oid AND objid = hashtext(${ref})::oid AND granted`.then((r) => r[0]?.n ?? 0, () => 0)
      if (n < 1) throw new Claimed(`The hold on payment ${ref} at ${h.id} was lost in the middle, so this was undone before anything was switched on. Try again.`)
    }
  }
  try {
    for (const b of inOrder) {
      if (saysPooled(b.databaseUrl)) throw new Claimed(`${b.id}: ${SHARED}. Nothing was switched on.`)
      const db = single(b.databaseUrl), left = Math.floor(HOLD_MS - room - (Date.now() - started))
      holds.push({ id: b.id, db })
      if (left < 1) throw new Claimed(LATE)
      try {
        // The database itself ends the wait when the time for beginning the work is over.
        await db.$executeRawUnsafe(`SET lock_timeout = ${left}`)
        // Proved first, with a hold that means nothing, from a second connection: a hold on this connection keeps others out (session-hold.ts).
        if (!(await keepsHolds(b.databaseUrl, db))) throw new Claimed(`${b.id}: ${SHARED}. Nothing was switched on.`)
        await db.$executeRaw`SELECT pg_advisory_lock(${ACROSS}::int, hashtext(${ref}))`
        if (b.id !== own) {
          for (const u of await usesOf(db, ref)) {
            if (sameDestination(destination, u.destination)) throw new Claimed(`Payment ${ref} already paid ${u.words} of ${b.id}, into the same account. Nothing was switched on.`)
            if (!reviewed.has(`${b.id}\n${u.key}`)) throw new Claimed(`Payment ${ref} was already counted at ${b.id} (${u.words}). It is HELD until two different receipts are seen: then write "server/bills.ts ${own} distinct ${ref} ${b.id} <this receipt> <their receipt> <who>". Nothing was switched on.`)
          }
        }
      } catch (error) {
        if (error instanceof Claimed) throw error
        if (/55P03|lock timeout/i.test(String((error as { message?: string })?.message ?? error))) throw new Claimed(`Somebody else is busy with payment ${ref}. ${LATE}`)
        throw new Claimed(`${b.id} could not be read, so it is not known whether this payment was used there. Nothing was switched on.`)
      }
    }
    if (Date.now() - started > HOLD_MS - room) throw new Claimed(LATE)
    await stillHeld()
    // While the work runs the holds say a word now and then, so that nothing between here and the databases takes a
    // quiet connection for a dead one.
    quiet = setInterval(() => { for (const h of holds) void h.db.$queryRaw`SELECT 1`.catch(() => {}) }, pingMs())
    return await work(stillHeld)
  } finally { clearInterval(quiet); for (const h of holds) await h.db.$disconnect().catch(() => {}) }
}

/**
 * A person at Vyra has seen two different receipts: the one this business shows and the one the other business's payment
 * was counted for. Written in this business's own database, for exactly the uses found there now. Refused when the other
 * business has not counted this number (there is nothing to review) and when the two receipts are described alike.
 */
export async function reviewDistinct(businesses: DirectoryEntry[], own: string, reference: string, other: string, ownReceipt: string, otherReceipt: string, reviewer: string): Promise<{ uses: string[]; repeated: boolean }> {
  const ref = tidyReference(reference), mine = businesses.find((b) => b.id === own), theirs = businesses.find((b) => b.id === other)
  // What is compared is what will be kept: each description whole (never cut), and the two must differ in their letters
  // and digits, not only in signs, spaces, capitals or the script of a digit.
  const kept = (s: string) => s.trim().replace(/\s+/g, ' '), mineKept = kept(ownReceipt), theirsKept = kept(otherReceipt)
  if (!mine || !theirs || own === other) throw new Claimed('Name this business and the other business.')
  // Nothing that is kept and printed later may hold a line break or another sign that cannot be seen.
  if (/[\p{Cc}\p{Cf}]/u.test(reviewer.trim()) || /[\p{Cc}\p{Cf}]/u.test(mineKept) || /[\p{Cc}\p{Cf}]/u.test(theirsKept)) throw new Claimed('Write the receipts and the name on one line each, in letters, digits and ordinary signs. Nothing was written.')
  if (!ref || !reviewer.trim() || reviewer.trim().length > 80) throw new Claimed('Write the number of the payment and who looked (a name of at most 80 characters).')
  if (mineKept.length > RECEIPT_MOST || theirsKept.length > RECEIPT_MOST) throw new Claimed(`Describe each receipt in at most ${RECEIPT_MOST} characters. Nothing was written.`)
  if (tidyReference(mineKept).length < 8 || tidyReference(theirsKept).length < 8) throw new Claimed('Describe each receipt: where it came from, its day and its amount.')
  if (receiptKey(mineKept) === receiptKey(theirsKept)) throw new Claimed('These are the same receipt twice. Two different receipts are needed.')
  const theirDb = open(theirs.databaseUrl), ownDb = open(mine.databaseUrl)
  try {
    const uses = await theirDb.$transaction((tx) => usesOf(tx, ref)).catch(() => { throw new Claimed(`${other} could not be read.`) })
    if (!uses.length) throw new Claimed(`${other} has not counted payment ${ref}. There is nothing to review.`)
    let added = 0
    for (const u of uses) added += (await ownDb.paymentReview.createMany({ data: [{ reference: ref, business: other, use: u.key, ownReceipt: mineKept, otherReceipt: theirsKept, reviewer: reviewer.trim() }], skipDuplicates: true })).count
    return { uses: uses.map((u) => u.words), repeated: added === 0 }
  } finally { await theirDb.$disconnect(); await ownDb.$disconnect() }
}

/** The reviews written in one business, for the check. */
export const reviewsOf = async (db: PrismaClient): Promise<{ reference: string; business: string; use: string; reviewer: string }[]> => db.paymentReview.findMany({ select: { reference: true, business: true, use: true, reviewer: true } })
