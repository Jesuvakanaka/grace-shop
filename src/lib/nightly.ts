// The steps of the nightly job for one shop's database, in order: visit counts, popularity ranking, review photos nobody needs.
// Used by scripts/analytics-rollup.ts (one shop) and server/nightly.ts (every business on a server, ZP-979). Each step fails alone.
import type { PrismaClient } from '@prisma/client'
import { runRollup, type RollupPlan } from './analytics/rollup'
import { runRanking } from './ranking/job'
import type { NightlyStep } from './ranking/nightly'
import { runReviewPhotoCleanup } from './reviews/cleanup-job'

export function nightlySteps(prisma: PrismaClient, plan: RollupPlan, rank: boolean): NightlyStep[] {
  const steps: NightlyStep[] = [
    {
      name: 'analytics-rollup',
      run: async () => {
        const result = await runRollup(prisma, plan)
        return { from: plan.from, to: plan.to, days: result.days.length, skipped: result.skipped, pruned: result.pruned }
      },
    },
  ]
  if (rank) {
    // ZP-506: popularity scores, today's feed ranks and the automatic Featured set.
    steps.push({
      name: 'ranking',
      run: async () => {
        const r = await runRanking(prisma)
        return { day: r.day, mode: r.mode, pieces: r.pieces, totalViews: r.totalViews, ranked: r.ranked, featuredChanged: r.featuredChanged.length }
      },
    })
  }
  // ZP-508: the nightly review-photo sweep always runs.
  steps.push({ name: 'reviews-cleanup', run: () => runReviewPhotoCleanup(prisma) })
  return steps
}
