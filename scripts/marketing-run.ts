// ZP-1200: the Marketing hub runner. First closes campaigns whose last day is over and withdraws
// their unsent posts (ZP-1124), then publishes SCHEDULED posts that are due, but only when
// every go-live condition holds (GRACE_MARKETING_LIVE=true, live switch on in settings, channel
// connected, post approved). Otherwise posts stay SCHEDULED. Run it every few minutes
// (Cloud Run job / scheduler, not configured here) or by hand:
//
//   npm run marketing:run
//   npm run marketing:run -- --max 5
//
// ZP-1120: when the owner turned retention on in Settings, it also clears personal details older than the set periods
// (counts only in the output). Off by default, and then it does nothing.
// ZP-1128: it also makes the owner's after-sale follow-up tasks that are due (reminders only; nothing is sent).
// It also sends customer messages (approved broadcasts that are due or already sending), only to opted-in contacts, through the same gate.
// Multi-store: runs once per LIVE store, each inside its own store's scope (a draft or paused store sends nothing).
// Needs DATABASE_URL. Prints only counts and plain reasons, never tokens. Exits 1 if a post failed.
import prisma from '../src/lib/db'
import { forEachStore } from '../src/lib/stores'
import { hubEnabled } from '../src/lib/marketing/flags'
import { runDueBroadcasts } from '../src/lib/marketing/broadcasts'
import { runDuePosts } from '../src/lib/marketing/publish'
import { applyRetention } from '../src/lib/marketing/privacy'
import { makeDueFollowUps } from '../src/lib/marketing/followups'
import { liveFetch } from '../src/lib/marketing/live-fetch'

async function main(): Promise<number> {
  if (!hubEnabled()) {
    console.log('marketing-run: the marketing hub is switched off (GRACE_MARKETING_HUB=false).')
    return 0
  }
  const i = process.argv.indexOf('--max')
  const max = i >= 0 ? Number(process.argv[i + 1]) : 10
  if (!Number.isInteger(max) || max < 1) {
    console.error('marketing-run: --max must be a whole number of 1 or more.')
    return 1
  }
  try {
    const runs = await forEachStore(async () => {
      const r = await runDuePosts(prisma, new Date(), { fetch: liveFetch() }, { max })
      // Customer messages: start approved ones whose time has come and carry on with ones being sent (500 a run at most, gently).
      const m = await runDueBroadcasts(prisma, new Date(), { fetch: liveFetch() }, { max: 500 })
      const kept = await applyRetention(prisma, new Date())
      // ZP-1128: after-sale follow-up tasks for the owner (reminders only, nothing is sent).
      const fu = await makeDueFollowUps(prisma, new Date())
      return { r, m, kept, fu }
    }, { status: ['LIVE'] })
    let code = 0
    for (const run of runs) {
      if (!run.ok) {
        console.error(`marketing-run [${run.store}] failed: ${run.error}`)
        code = 1
        continue
      }
      const { r, m, kept, fu } = run.result
      console.log(JSON.stringify({ store: run.store, followUps: fu.enabled ? { made: fu.made } : 'off', retention: kept.enabled ? { enquiriesCleared: kept.enquiries, sendErrorsCleared: kept.sendErrors } : 'off', endedCampaigns: r.endedCampaigns.length, withdrawn: r.withdrawn.length, checked: r.checked, published: r.published.length, failed: r.failed.length, uncertain: r.uncertain.length, blocked: r.blocked.length, reason: r.reason, messages: { started: m.started.length, continued: m.continued.length, blocked: m.blocked.length, reason: m.blocked[0]?.reason ?? null } }))
      // A failed or uncertain post needs the owner, so the run reports it.
      if (r.failed.length > 0 || r.uncertain.length > 0) code = 1
    }
    return code
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('marketing-run failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  })
