// ZP-493: nightly analytics rollup + retention. Runs as a Cloud Run job
// (same image, command override) or locally:
//
//   npm run analytics:rollup                                 # day before yesterday + yesterday (Harare), then prune
//   npm run analytics:rollup -- --date 2026-11-01            # one day again (idempotent)
//   npm run analytics:rollup -- --from 2026-11-01 --to 2026-11-30   # backfill (last 90 days only)
//   npm run analytics:rollup -- --no-prune                   # skip retention deletes
//   npm run analytics:rollup -- --no-rank                    # skip the ZP-506 ranking step
//
// Steps, each in its own try/catch (src/lib/ranking/nightly.ts): the rollup,
// the popularity ranking (ZP-506, src/lib/ranking/job.ts) and the review-photo
// sweep (ZP-508). A failing step never skips the others; the job exits 1 at
// the end if any step failed. Bad arguments exit 1 before anything runs.
// Needs DATABASE_URL. Prints only counts.
// Scheduling: docs/storefront/analytics.md ("Rollup job").
import { PrismaClient } from '@prisma/client'
import { parseRollupArgs } from '../src/lib/analytics/rollup'
import { nightlySteps } from '../src/lib/nightly'
import { splitRankArg } from '../src/lib/ranking/job'
import { runNightlySteps } from '../src/lib/ranking/nightly'
import { keepsHolds, SHARED } from '../src/lib/session-hold'

async function main(): Promise<number> {
  const { rank, rest } = splitRankArg(process.argv.slice(2))
  const plan = parseRollupArgs(rest)
  const prisma = new PrismaClient()
  // ZP-979: one copy of the nightly work at a time for one database, the same turn server/nightly.ts takes (979, 1).
  // It lives on a connection of its own. If it cannot be taken within ten minutes, or the address shares connections
  // (a hold would keep nobody out), nothing is run and the job ends with 1; the next night's run does the work.
  const url = process.env.DATABASE_URL ?? ''
  const one = (() => { try { const u = new URL(url); u.searchParams.set('connection_limit', '1'); return u.toString() } catch { return url } })()
  const turn = new PrismaClient({ datasources: { db: { url: one } }, log: [] })
  try {
    try {
      if (!(await keepsHolds(url, turn))) throw new Error(SHARED)
      await turn.$executeRawUnsafe('SET lock_timeout = 600000')
      await turn.$executeRaw`SELECT pg_advisory_lock(979::int, 1)`
    } catch (e) {
      console.error(`analytics-rollup not run, the turn could not be taken (${e instanceof Error && e.message === SHARED ? SHARED : 'another copy is running, or the database did not answer'})`)
      return 1
    }
    return await runNightlySteps(nightlySteps(prisma, plan, rank))
  } finally {
    await turn.$executeRaw`SELECT pg_advisory_unlock(979::int, 1)`.catch(() => {})
    await turn.$disconnect().catch(() => {})
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('analytics-rollup failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
