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

async function main(): Promise<number> {
  const { rank, rest } = splitRankArg(process.argv.slice(2))
  const plan = parseRollupArgs(rest)
  const prisma = new PrismaClient()
  try {
    return await runNightlySteps(nightlySteps(prisma, plan, rank))
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('analytics-rollup failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
