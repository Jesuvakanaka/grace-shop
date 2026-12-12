// ZP-1200: pull marketing results into MarketingMetric: post visits and enquiries from the analytics rollup, reach
// and clicks from Facebook/Instagram insights (read only), and ad results from Meta. Safe to run any time, as often
// as you like (daily is enough). Needs DATABASE_URL. Prints counts only, never tokens.
//
//   npm run marketing:results
import prisma from '../src/lib/db'
import { forEachStore } from '../src/lib/stores'
import { hubEnabled } from '../src/lib/marketing/flags'
import { syncAllResults } from '../src/lib/marketing/results'
import { liveFetch } from '../src/lib/marketing/live-fetch'

async function main(): Promise<number> {
  if (!hubEnabled()) {
    console.log('marketing-results: the marketing hub is switched off (GRACE_MARKETING_HUB=false).')
    return 0
  }
  try {
    // Multi-store: once per LIVE store, each inside its own store's scope.
    const runs = await forEachStore(() => syncAllResults(prisma, { username: 'system', role: 'SYSTEM' }, { fetch: liveFetch() }), { status: ['LIVE'] })
    let code = 0
    for (const run of runs) {
      if (!run.ok) {
        console.error(`marketing-results [${run.store}] failed: ${run.error}`)
        code = 1
        continue
      }
      const s = run.result
      console.log(JSON.stringify({ store: run.store, posts: s.posts, ads: s.ads, postInsightsFailed: s.postInsightsFailed.length, adsFailed: s.adsFailed.length }))
      for (const f of s.postInsightsFailed) console.log(`[${run.store}] post ${f.postId}: ${f.error}`)
      for (const f of s.adsFailed) console.log(`[${run.store}] ad ${f.adId}: ${f.error}`)
      if (s.adsFailed.length > 0) code = 1
    }
    return code
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('marketing-results failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
