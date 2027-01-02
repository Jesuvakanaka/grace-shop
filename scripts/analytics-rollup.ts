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
import { refusing, takeHold, untilQuiet, working, type Hold } from '../src/lib/session-hold'

async function main(): Promise<number> {
  const { rank, rest } = splitRankArg(process.argv.slice(2))
  const plan = parseRollupArgs(rest)
  const base = new PrismaClient({ datasources: { db: { url: working(process.env.DATABASE_URL ?? '') } } })
  // ZP-979: one copy of the nightly work at a time for one database, the same turn server/nightly.ts takes (979, 1): a
  // lock inside one open transaction of its own (src/lib/session-hold.ts), asked about every few seconds. It waits up to
  // ten minutes for another copy. Without the turn nothing is run; once it is lost the step in the middle is stopped
  // at its next question and the steps after it are not run. The job then ends with 1 and the next night does the work.
  let turn: Hold | null = null, lost = false
  const prisma = refusing(base, () => (lost ? 'stopped, the turn was lost in the middle' : null), async () => { if (turn && !(await turn.still())) lost = true })
  try {
    try { turn = await takeHold(process.env.DATABASE_URL ?? '', 979, { id: 1 }, { waitMs: 600_000, keepMs: 3 * 3600_000 }); turn.onLost(() => { lost = true }) } catch {
      console.error('analytics-rollup not run, the turn could not be taken (another copy is running, or the database did not answer)')
      return 1
    }
    // An earlier copy that lost this turn may still have a statement at the database: it is let finish first.
    try { await untilQuiet(base, 600_000) } catch { console.error('analytics-rollup not run, work of an earlier copy is still at the database'); return 1 }
    const held = turn, steps = nightlySteps(prisma, plan, rank).map((step) => ({ ...step, run: async () => { if (lost || !(await held.still())) { lost = true; throw new Error('not run, the turn was lost in the middle') } return step.run() } }))
    return await runNightlySteps(steps)
  } finally {
    await turn?.release().catch(() => {})
    await base.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('analytics-rollup failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
