// ZP-1676 / ZP-979: a hold (a payment number in payment-claims.ts, the nightly turn in nightly.ts) is a lock that belongs
// to ONE database connection for as long as that connection lives. An address that shares connections between programs
// (a pooler that hands a connection to somebody else after every statement) breaks that without any error: two programs
// can both "have" the hold. So such an address is refused, and every hold is proved from a second connection.
import { PrismaClient } from '@prisma/client'

export const SHARED = 'this database address shares its connections between programs, so a hold cannot be kept on it. Use the direct address of the database'

/** An address that says of itself that it is a pooler. */
export function saysPooled(url: string): boolean {
  try { const u = new URL(url); return u.searchParams.get('pgbouncer') === 'true' || u.port === '6543' || /pooler|pgbouncer/i.test(u.hostname) } catch { return false }
}

/**
 * Asked from a second connection of its own: can somebody else take this hold now? With one connection per program the
 * answer is no, and the hold is ours. Where connections are shared, the second connection is (or may be) the very one
 * that holds it, takes it again, and so shows that the hold keeps nobody out. Anything unclear counts as not ours.
 */
export async function holdIsOurs(url: string, classId: number, key: { text: string } | { id: number }): Promise<boolean> {
  let probe: PrismaClient | undefined
  try {
    const u = new URL(url); u.searchParams.set('connection_limit', '1')
    probe = new PrismaClient({ datasources: { db: { url: u.toString() } }, log: [] })
    for (let i = 0; i < 3; i++) {
      const [r] = 'text' in key
        ? await probe.$queryRaw<{ got: boolean }[]>`SELECT pg_try_advisory_lock(${classId}::int, hashtext(${key.text})) AS got`
        : await probe.$queryRaw<{ got: boolean }[]>`SELECT pg_try_advisory_lock(${classId}::int, ${key.id}::int) AS got`
      if (r?.got !== false) {
        if ('text' in key) await probe.$queryRaw`SELECT pg_advisory_unlock(${classId}::int, hashtext(${key.text}))`.catch(() => {})
        else await probe.$queryRaw`SELECT pg_advisory_unlock(${classId}::int, ${key.id}::int)`.catch(() => {})
        return false
      }
    }
    return true
  } catch { return false } finally { await probe?.$disconnect().catch(() => {}) }
}

/**
 * Asked BEFORE the real hold is taken (a hold taken on a shared connection stays behind on it, for nobody): a hold
 * that means nothing is taken on `holder`, proved from a second connection, and let go again.
 */
export async function keepsHolds(url: string, holder: PrismaClient): Promise<boolean> {
  if (saysPooled(url)) return false
  const scratch = Math.floor(Math.random() * 2_000_000_000)
  try {
    await holder.$executeRaw`SELECT pg_advisory_lock(${TRIAL}::int, ${scratch}::int)`
    try { return await holdIsOurs(url, TRIAL, { id: scratch }) } finally { await holder.$executeRaw`SELECT pg_advisory_unlock(${TRIAL}::int, ${scratch}::int)`.catch(() => {}) }
  } catch { return false }
}
const TRIAL = 7979
