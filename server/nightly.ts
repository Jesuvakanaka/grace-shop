// ZP-979: the nightly work of every business on this server, one after the other: counts yesterday's visits, deletes visit
// details older than 90 days, orders the products by interest, and deletes review photos nobody needs.
//   npx tsx server/nightly.ts                                       every business
//   npx tsx server/nightly.ts msasa                                 one business
//   npx tsx server/nightly.ts msasa --from 2027-01-01 --to 2027-01-07   days that were missed (up to 90 days back)
// Each business is worked on with its own database and its own photos. One that fails or hangs does not stop the others; the
// program then ends with 1. Running it twice does no harm. Prints counts only.
import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { parseRollupArgs } from '../src/lib/analytics/rollup'
import { BUSINESS_STORE, type Business } from '../src/lib/business-context'
import { nightlySteps } from '../src/lib/nightly'
import { splitRankArg } from '../src/lib/ranking/job'
import { runNightlySteps } from '../src/lib/ranking/nightly'
import { readDirectory, type DirectoryEntry } from './directory'

/** Longest time for one business, in seconds. The whole job is given longer: --task-timeout in deploy-vyra.yml. */
const LONGEST = 600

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
    const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    let late = false, timer: NodeJS.Timeout | undefined
    const out = {
      log: (line: string) => { if (!late) console.log(`${b.id} ${line}`) },
      // The database's own words can hold a row of the shop's data, so only the step and the error's number are shown.
      logError: (line: string) => { if (!late) console.error(`${b.id} ${line.split(':')[0]} (${/\bP\d{4}\b/.exec(line)?.[0] ?? /Code: `(\w{5})`/.exec(line)?.[1] ?? 'no number'})`) },
    }
    try {
      const work = store.run(business, () => runNightlySteps(nightlySteps(db, plan, rank), out))
      const limit = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), longest * 1000) })
      const result = await Promise.race([work, limit])
      if (result !== 'late') return result === 0
      late = true
      work.catch(() => {})
      console.error(`${b.id} took longer than ${longest} seconds and was left`)
      return false
    } finally {
      clearTimeout(timer)
      if (late) void db.$disconnect().catch(() => {}); else await db.$disconnect()
    }
  }
  const failed: string[] = []
  for (const b of businesses) if (!(await one(b).catch(() => false))) failed.push(b.id)
  console.log(`Done: ${businesses.length - failed.length} of ${businesses.length}.${failed.length ? ` FAILED: ${failed.join(', ')}.` : ''}`)
  return failed.length ? 1 : 0
}

main().then((code) => process.exit(code), (error: unknown) => { console.error(error instanceof Error && !error.name.startsWith('PrismaClient') ? error.message : 'The database refused.'); process.exit(1) })
