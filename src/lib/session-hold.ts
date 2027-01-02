// ZP-1676 / ZP-979: a hold (a payment number in server/payment-claims.ts, the nightly turn in server/nightly.ts and
// scripts/analytics-rollup.ts) keeps every other program out of the same thing for as long as it is kept.
//
// The hold is a lock taken INSIDE ONE OPEN DATABASE TRANSACTION, and it lives exactly as long as that transaction.
// That is the one thing every kind of database address keeps together: also an address that shares connections between
// programs (a pooler) gives one program one connection for the whole of a transaction. An earlier version kept the
// lock on a connection without a transaction and tried to prove by a trial that the connection was not shared; an
// independent check passed that trial on a busy pooler (1 Jan 2027), and locks were left behind for nobody.
//
// While it is kept the transaction is asked, every few seconds, whether the lock is still its own. That keeps it from
// looking idle, and it is how a lost hold is noticed. Anything unclear counts as lost.
import { Prisma, PrismaClient } from '@prisma/client'

export interface Hold {
  /** Is the lock still this transaction's own, now? False for good once it was lost. */
  still(): Promise<boolean>
  /** Called when the hold is found lost by the regular asking (not by `still`). */
  onLost(tell: () => void): void
  /** Lets go. Safe to call twice. */
  release(): Promise<void>
}
export class NoHold extends Error { constructor(readonly busy: boolean, message: string) { super(message) } }

/** How often a hold is asked about. VYRA_TURN_PING_SECONDS changes it (tests use 1). */
export const pingMs = (): number => { const n = Number(process.env.VYRA_TURN_PING_SECONDS ?? 2); return (n > 0 ? n : 2) * 1000 }

/**
 * Takes the lock (classId, key) in the database at `url`, waiting at most `waitMs` (left out: as long as the database
 * itself allows), and keeps it for at most `keepMs`. Throws NoHold when it cannot be taken.
 */
export async function takeHold(url: string, classId: number, key: { text: string } | { id: number }, opts: { waitMs?: number; keepMs: number }): Promise<Hold> {
  let one = url
  try { const u = new URL(url); u.searchParams.set('connection_limit', '1'); one = u.toString() } catch { /* the client says what is wrong with it */ }
  const client = new PrismaClient({ datasources: { db: { url: one } }, log: [] })
  let tx: Prisma.TransactionClient | null = null, lost = false, ended = false, free!: () => void, told: (() => void) | null = null
  const done = new Promise<void>((r) => { free = r })
  let chain: Promise<unknown> = Promise.resolve()
  const mine = (t: Prisma.TransactionClient) => ('text' in key
    ? t.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND classid = ${classId}::oid AND objid = hashtext(${key.text})::oid AND granted`
    : t.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND classid = ${classId}::oid AND objid = ${key.id}::oid AND granted`).then((r) => (r[0]?.n ?? 0) >= 1)
  // One question at a time: a transaction answers one after the other.
  const ask = (): Promise<boolean> => { const next = chain.then(async () => (!lost && !ended && tx ? await mine(tx) : false)).catch(() => false); chain = next; return next.then((ok) => { if (!ok && !ended && !lost) { lost = true; told?.() } return ok }) }
  let running: Promise<void> = Promise.resolve()
  const taken = new Promise<void>((ready, failed) => {
    running = client.$transaction(async (t) => {
      if (opts.waitMs !== undefined) await t.$executeRawUnsafe(`SET LOCAL lock_timeout = ${Math.max(1, Math.floor(opts.waitMs))}`)
      if ('text' in key) await t.$executeRaw`SELECT pg_advisory_xact_lock(${classId}::int, hashtext(${key.text}))`
      else await t.$executeRaw`SELECT pg_advisory_xact_lock(${classId}::int, ${key.id}::int)`
      if (!(await mine(t))) throw new Error('the lock is not this transaction\'s own')
      tx = t; ready()
      await done
    }, { timeout: (opts.waitMs ?? 0) + opts.keepMs, maxWait: Math.min(opts.waitMs ?? 20_000, 20_000) }).catch((e: unknown) => { if (!ended && !lost) { lost = true; told?.() } failed(e) })
  })
  try { await taken } catch (e) {
    await client.$disconnect().catch(() => {})
    const words = String((e as { message?: string })?.message ?? e)
    throw new NoHold(/55P03|lock timeout|lock_timeout/i.test(words), words)
  }
  const regular = setInterval(() => { void ask() }, pingMs())
  regular.unref?.()
  return {
    still: ask,
    onLost: (tell) => { told = tell; if (lost) tell() },
    release: async () => { if (ended) return; ended = true; clearInterval(regular); free(); await chain.catch(() => {}); await running.catch(() => {}); await client.$disconnect().catch(() => {}) },
  }
}

/**
 * Takes the lock (classId, key) for a moment only, reads under it, and lets it go: one connection, opened and closed
 * here. Whoever holds that lock for their own work is waited for (at most `waitMs`), so what is read is what they left.
 * Throws NoHold (busy) when the wait ends first.
 */
export async function lookUnder<T>(url: string, classId: number, key: { text: string }, waitMs: number, read: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let one = url
  try { const u = new URL(url); u.searchParams.set('connection_limit', '1'); one = u.toString() } catch { /* the client says what is wrong with it */ }
  const client = new PrismaClient({ datasources: { db: { url: one } }, log: [] })
  try {
    return await client.$transaction(async (t) => {
      await t.$executeRawUnsafe(`SET LOCAL lock_timeout = ${Math.max(1, Math.floor(waitMs))}`)
      await t.$executeRaw`SELECT pg_advisory_xact_lock(${classId}::int, hashtext(${key.text}))`
      return read(t)
    }, { timeout: waitMs + 30_000, maxWait: Math.min(waitMs, 20_000) })
  } catch (e) {
    const words = String((e as { message?: string })?.message ?? e)
    if (/55P03|lock timeout|lock_timeout/i.test(words)) throw new NoHold(true, words)
    throw e
  } finally { await client.$disconnect().catch(() => {}) }
}

/** The name that connections doing turn-guarded work carry at the database, so that the next holder of the turn can see them. */
export const WORKING = 'vyra-turn-work'
/** The address for a client that does turn-guarded work: marked with WORKING. */
export function working(url: string): string {
  try { const u = new URL(url); u.searchParams.set('application_name', WORKING); return u.toString() } catch { return url }
}
/**
 * For the NEW holder of a turn, before it begins: waits until no other connection marked WORKING in this database is in
 * the middle of anything. A copy that lost the turn may still have a statement at the database; that statement is let
 * finish (or its transaction end) before this copy asks for anything of its own. `settleMs` first: a statement the old
 * copy sent in the moment it lost the turn has then arrived. Throws when it is not quiet within `waitMs`.
 */
export async function untilQuiet(db: PrismaClient, waitMs: number, settleMs = 1_000): Promise<void> {
  await new Promise((r) => setTimeout(r, settleMs))
  for (const until = Date.now() + waitMs; ;) {
    const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = ${WORKING} AND pid <> pg_backend_pid() AND state <> 'idle'`
    if (n === 0) return
    if (Date.now() > until) throw new Error('work of an earlier copy is still at the database')
    await new Promise((r) => setTimeout(r, 500))
  }
}

/**
 * A database client that answers nothing more once `stopped()` gives a reason: a step in the middle of its work stops
 * there. With `confirm`, every question first asks (a round trip of its own) whether the turn is still held, so that
 * between "the turn is lost" and "no new statement is sent" lies one round trip, not the time between two pings.
 */
export function refusing(base: PrismaClient, stopped: () => string | null, confirm?: () => Promise<void>): PrismaClient {
  return base.$extends({ query: { $allOperations: async ({ args, query }) => { const why = stopped(); if (why) throw new Error(why); if (confirm) { await confirm(); const now = stopped(); if (now) throw new Error(now) } return query(args) } } }) as unknown as PrismaClient
}
