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
import scoped from '../src/lib/db'
import { forEachStore } from '../src/lib/stores'
import { parseRollupArgs, pruneAnalytics, runRollup } from '../src/lib/analytics/rollup'
import { runReviewPhotoCleanup } from '../src/lib/reviews/cleanup-job'
import { runRanking, splitRankArg } from '../src/lib/ranking/job'
import { runNightlySteps, type NightlyStep } from '../src/lib/ranking/nightly'

async function main(): Promise<number> {
  const { rank, rest } = splitRankArg(process.argv.slice(2))
  const plan = parseRollupArgs(rest)
  const prisma = new PrismaClient()
  try {
    const steps: NightlyStep[] = [
      {
        name: 'analytics-rollup',
        // Multi-store: every store's day is rolled up on its own (raw SQL filtered by store); pruning is shared.
        run: async () => {
          const runs = await forEachStore((store) => runRollup(prisma, { ...plan, prune: false, shop: store.key }))
          const failed = runs.filter((r) => !r.ok)
          if (failed.length) throw new Error(failed.map((r) => `${r.store}: ${'error' in r ? r.error : ''}`).join('; '))
          const pruned = plan.prune ? await pruneAnalytics(prisma) : null
          const skipped = runs.flatMap((r) => (r.ok ? r.result.skipped.map((d) => `${r.store} ${d}`) : []))
          return { from: plan.from, to: plan.to, stores: runs.length, skipped, pruned }
        },
      },
    ]
    if (rank) {
      // ZP-506: popularity scores, today's feed ranks and the automatic Featured set.
      steps.push({
        name: 'ranking',
        run: async () => {
          // The ranking reads and writes through the scoped client, once per store.
          const runs = await forEachStore(() => runRanking(scoped))
          const failed = runs.filter((r) => !r.ok)
          if (failed.length) throw new Error(failed.map((r) => `${r.store}: ${'error' in r ? r.error : ''}`).join('; '))
          return { stores: runs.map((x) => (x.ok ? { store: x.store, day: x.result.day, mode: x.result.mode, pieces: x.result.pieces, ranked: x.result.ranked, featuredChanged: x.result.featuredChanged.length } : null)) }
        },
      })
    }
    // ZP-508: the nightly review-photo sweep always runs.
    steps.push({ name: 'reviews-cleanup', run: () => runReviewPhotoCleanup(prisma) })
    return await runNightlySteps(steps)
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
