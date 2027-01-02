// ZP-979: the nightly work of every business on this server, one after the other: counts yesterday's visits, deletes visit
// details older than 90 days, orders the products by interest, and deletes review photos nobody needs.
//   npx tsx server/nightly.ts                                       every business
//   npx tsx server/nightly.ts msasa                                 one business
//   npx tsx server/nightly.ts msasa --from 2027-01-01 --to 2027-01-07   days that were missed (up to 90 days back)
// Each business is worked on with its own database and its own photos. One that fails or hangs does not stop the others; the
// program then ends with 1. Running it twice does no harm, also at the same moment: the second copy waits for the first.
// Prints counts only.
import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { parseRollupArgs } from '../src/lib/analytics/rollup'
import { BUSINESS_STORE, type Business } from '../src/lib/business-context'
import { nightlySteps } from '../src/lib/nightly'
import { splitRankArg } from '../src/lib/ranking/job'
import { runNightlySteps } from '../src/lib/ranking/nightly'
import { readDirectory, type DirectoryEntry } from './directory'
import { refusing, takeHold, untilQuiet, working, type Hold } from '../src/lib/session-hold'

/** Longest time for one business, in seconds. The whole job is given longer: --task-timeout in deploy-vyra.yml. */
const LONGEST = 600
/** The lock that lets one copy of this job work on a business at a time (its number is the issue's). */
const ONE_AT_A_TIME = 979

/** The turn lives on one connection and no other. */


async function main(): Promise<number> {
  const env = process.env, args = process.argv.slice(2), all = readDirectory(env)
  if (env.GRACE_MULTI_BUSINESS !== 'true') throw new Error('GRACE_MULTI_BUSINESS must be true.')
  const gcs = env.GRACE_IMAGE_STORAGE === 'gcs'
  if (!gcs && env.GRACE_IMAGE_STORAGE !== 'local') throw new Error('GRACE_IMAGE_STORAGE must be gcs or local.')
  const only = args[0] && !args[0].startsWith('--') ? args.shift() : undefined
  const businesses = only ? all.filter((b) => b.id === only) : all
  if (!businesses.length) throw new Error(`There is no business ${only}.`)
  const { rank, rest } = splitRankArg(args), plan = parseRollupArgs(rest), longest = Number(env.VYRA_NIGHTLY_SECONDS ?? LONGEST)
  if (!(longest > 0)) throw new Error('VYRA_NIGHTLY_SECONDS must be a number of seconds.')
  // Nothing may fall back to one shop's database or photos.
  for (const s of ['DATABASE_URL', 'DIRECT_URL', 'GRACE_IMAGE_BUCKET', 'GRACE_IMAGE_DIR']) delete env[s]
  const store = new AsyncLocalStorage<Business>()
  ;(globalThis as Record<symbol, unknown>)[BUSINESS_STORE] = store

  async function one(b: DirectoryEntry): Promise<boolean> {
    const business: Business = {
      id: b.id, databaseUrl: b.databaseUrl, brand: { name: b.name, tagline: '' }, websites: b.websites, storefrontHosts: Object.values(b.websites), adminHosts: [b.office],
      ...(gcs ? { imageBucket: b.photos } : { imageDir: path.resolve(b.photos) }),
    }
    // Every question the steps ask the database goes through here: once the turn is lost, or this business was left as
    // too slow, the next question is refused, so a step that is in the middle stops there and writes nothing more.
    let late = false, lost = false, timer: NodeJS.Timeout | undefined, turn: Hold | null = null
    const base = new PrismaClient({ datasources: { db: { url: working(b.databaseUrl) } }, log: [] })
    // Before every question to the database the turn is asked about (a round trip of its own), not only every few seconds.
    const db = refusing(base, () => (lost ? 'stopped, the turn was lost in the middle' : late ? 'stopped, this business took too long' : null), async () => { if (turn && !(await turn.still())) lost = true })
    const out = {
      log: (line: string) => { if (!late) console.log(`${b.id} ${line}`) },
      // The database's own words can hold a row of the shop's data, so only the step and the error's number are shown.
      logError: (line: string) => { const head = line.split(':')[0], more = head.includes('not run') ? '' : /not run, [^:(]*/.exec(line)?.[0].trim() ?? ''; if (!late) console.error(`${b.id} ${head}${more ? `, ${more}` : ''} (${/\bP\d{4}\b/.exec(line)?.[0] ?? /Code: `(\w{5})`/.exec(line)?.[1] ?? 'no number'})`) },
    }
    try {
      // One copy at a time for one business. Two copies of this job can run together while a release swaps servers, or when
      // last night's is still going: their counting then collides in the database and the loser reports a failure that is
      // none (the counts stay right). The second copy waits here for the first and then does its own, harmless, round.
      // The hold is on a connection of its own and ends with it, so a copy that is stopped keeps nobody out.
      // The turn is taken first, on a connection of its own that does nothing else: the turn is that connection's for as
      // long as it lives (not a transaction left open, which a database set to end idle transactions would end in the
      // middle). If it cannot be taken, for whatever reason (the database cannot be reached, it refuses, it answers too
      // slowly), NOTHING is run: running without the turn is exactly the overlap this prevents. Each step is then
      // reported as failed and not run, and the next night's run, or a run by hand, does the work.
      // Before every step the turn is looked at again: if the connection was lost meanwhile, the steps left are not run.
      const mine = async () => { if (lost || !turn || !(await turn.still())) { lost = true; throw new Error('not run, the turn was lost in the middle') } }
      const all = nightlySteps(db, plan, rank), guarded = all.map((step) => ({ ...step, run: async () => { if (late) throw new Error('not run, this business took too long'); await mine(); return step.run() } }))
      const work = store.run(business, async () => {
        try {
          // The turn is a lock inside one open transaction of its own (src/lib/session-hold.ts), asked about every few
          // seconds. It waits for another copy as long as the database allows, and is kept for two hours at most.
          turn = await takeHold(b.databaseUrl, ONE_AT_A_TIME, { id: 1 }, { keepMs: 2 * 3600_000 }); turn.onLost(() => { lost = true })
          await mine()
        } catch (e) {
          for (const step of all) out.logError(`${step.name} failed, not run, the turn could not be taken: ${e instanceof Error ? e.message : String(e)}`)
          return 1
        }
        // An earlier copy that lost this turn may still have a statement at the database: it is let finish first, for at
        // most half of this business's time, and then this copy says why it did nothing.
        try { await untilQuiet(base, longest * 500); await mine() } catch (e) {
          for (const step of all) out.logError(`${step.name} failed, not run, ${e instanceof Error && /earlier copy/.test(e.message) ? 'work of an earlier copy is still at the database' : 'the turn was lost in the middle'}: -`)
          return 1
        }
        // The turn came only after this business was given up on: it is not begun now.
        if (late) return 1
        return await runNightlySteps(guarded, out)
      })
      const limit = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), longest * 1000) })
      const result = await Promise.race([work, limit])
      if (result !== 'late') return result === 0
      late = true
      work.catch(() => {})
      console.error(`${b.id} took longer than ${longest} seconds and was left`)
      return false
    } finally {
      clearTimeout(timer)
      const held = turn as Hold | null
      if (late) { void held?.release().catch(() => {}); void base.$disconnect().catch(() => {}) } else { await held?.release().catch(() => {}); await base.$disconnect().catch(() => {}) }
    }
  }
  const failed: string[] = []
  for (const b of businesses) if (!(await one(b).catch(() => false))) failed.push(b.id)
  console.log(`Done: ${businesses.length - failed.length} of ${businesses.length}.${failed.length ? ` FAILED: ${failed.join(', ')}.` : ''}`)
  return failed.length ? 1 : 0
}

main().then((code) => process.exit(code), (error: unknown) => { console.error(error instanceof Error && !error.name.startsWith('PrismaClient') ? error.message : 'The database refused.'); process.exit(1) })
