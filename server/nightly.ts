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
import { keepsHolds, saysPooled, SHARED } from '../src/lib/session-hold'

/** Longest time for one business, in seconds. The whole job is given longer: --task-timeout in deploy-vyra.yml. */
const LONGEST = 600
/** The lock that lets one copy of this job work on a business at a time (its number is the issue's). */
const ONE_AT_A_TIME = 979

/** The turn lives on one connection and no other. */
const oneConnection = (url: string) => { try { const u = new URL(url); u.searchParams.set('connection_limit', '1'); return u.toString() } catch { return url } }

const pingMs = () => { const n = Number(process.env.VYRA_TURN_PING_SECONDS ?? 20); return (n > 0 ? n : 20) * 1000 }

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
    let late = false, lost = false, timer: NodeJS.Timeout | undefined
    const base = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    const db = base.$extends({ query: { $allOperations: ({ args, query }) => { if (lost) throw new Error('stopped, the turn was lost in the middle'); if (late) throw new Error('stopped, this business took too long'); return query(args) } } }) as unknown as PrismaClient
    const guard = new PrismaClient({ datasources: { db: { url: oneConnection(b.databaseUrl) } }, log: [] })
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
      const mine = async () => { const n = await guard.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND classid = ${ONE_AT_A_TIME}::oid AND granted`.then((r) => r[0]?.n ?? 0, () => 0); if (n < 1) { lost = true; throw new Error('not run, the turn was lost in the middle') } }
      const all = nightlySteps(db, plan, rank), guarded = all.map((step) => ({ ...step, run: async () => { if (late) throw new Error('not run, this business took too long'); await mine(); return step.run() } }))
      const work = store.run(business, async () => {
        try {
          if (saysPooled(b.databaseUrl)) throw new Error(SHARED)
          if (!(await keepsHolds(b.databaseUrl, guard))) throw new Error(SHARED)
          await guard.$executeRaw`SELECT pg_advisory_lock(${ONE_AT_A_TIME}::int, 1)`; await mine()
        } catch (e) {
          for (const step of all) out.logError(`${step.name} failed, not run, the turn could not be taken: ${e instanceof Error ? e.message : String(e)}`)
          return 1
        }
        // The turn came only after this business was given up on: it is not begun now.
        if (late) return 1
        // While a step runs the turn's connection has nothing to do; it says a word now and then, so that nothing
        // between here and the database takes a quiet connection for a dead one and ends it.
        // The same word asks whether the turn is still this connection's: if not, the step in the middle is stopped.
        const quiet = setInterval(() => { void mine().catch(() => { lost = true }) }, pingMs())
        try { return await runNightlySteps(guarded, out) } finally { clearInterval(quiet) }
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
      for (const c of [base, guard]) { if (late) void c.$disconnect().catch(() => {}); else await c.$disconnect().catch(() => {}) }
    }
  }
  const failed: string[] = []
  for (const b of businesses) if (!(await one(b).catch(() => false))) failed.push(b.id)
  console.log(`Done: ${businesses.length - failed.length} of ${businesses.length}.${failed.length ? ` FAILED: ${failed.join(', ')}.` : ''}`)
  return failed.length ? 1 : 0
}

main().then((code) => process.exit(code), (error: unknown) => { console.error(error instanceof Error && !error.name.startsWith('PrismaClient') ? error.message : 'The database refused.'); process.exit(1) })
