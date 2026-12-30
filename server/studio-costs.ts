// ZP-1622: for the person who runs Vyra: what the AI work of each business cost, next to the credits it paid, and the stop
// for all AI work. The stop works at once, with no release; work already on its way at the provider finishes.
//   npx tsx server/studio-costs.ts report [YYYY-MM]
//   npx tsx server/studio-costs.ts <pause|resume> <all|business id>
import { PrismaClient } from '@prisma/client'
import { readCosts } from '../src/lib/studio/attempts'
import { CREDITS_PER_USD } from '../src/lib/studio/prices'
import { readDirectory } from './directory'

const usd = (n: number) => `$${n.toFixed(2)}`
async function main() {
  const [what, which] = process.argv.slice(2)
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(which ?? new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 7))
  if (!['report', 'pause', 'resume'].includes(what) || (what === 'report' ? !month : !which)) throw new Error('Use: report [YYYY-MM], or <pause|resume> <all|business id>')
  const list = readDirectory(process.env).filter((b) => what === 'report' || which === 'all' || b.id === which)
  if (!list.length) throw new Error(`There is no business "${which}".`)
  let failed = false
  for (const b of list) {
    const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    try {
      if (what !== 'report') {
        await db.studioAccount.update({ where: { id: 1 }, data: { pausedAt: what === 'pause' ? new Date() : null } })
        console.log(`${b.id}: AI work ${what === 'pause' ? 'is stopped' : 'is on'}.`)
        continue
      }
      // Months of Zimbabwe (UTC+2), as the owner's monthly limit.
      const at = (m: number) => new Date(Date.UTC(Number(month![1]), m, 1) - 2 * 3600_000), m = Number(month![2]) - 1
      const r = await readCosts(db, at(m), at(m + 1)), { pausedAt } = await db.studioAccount.findUniqueOrThrow({ where: { id: 1 } })
      const paid = r.creditsCharged / CREDITS_PER_USD
      console.log(`${b.id} ${month![0]}${pausedAt ? ' (AI work is stopped)' : ''}
  paid by the shop   ${usd(paid)} (${r.creditsCharged} credits, ${r.charged} parts)
  cost of the AI     ${usd(r.costUsd)}${r.estimatedUsd ? `, of which ${usd(r.estimatedUsd)} is an estimate` : ''}${r.checksUsd ? `, and ${usd(r.checksUsd)} for looking a second time` : ''}
  left               ${usd(paid - r.costUsd)}
  given to the shop  ${r.delivered} parts, ${Math.max(0, r.delivered - r.charged)} of them free corrections
  paid for nothing   ${usd(r.wastedUsd)} (${r.tries.UNUSED} not used, ${r.tries.UNKNOWN} without an answer)
  turned away        ${r.tries.REFUSED}, on their way ${r.tries.STARTED}`)
      if (r.unmatched.length) console.log(`  LOOK AT THIS: credits taken with no AI work written down: ${r.unmatched.slice(0, 10).join('; ')}${r.unmatched.length > 10 ? `, and ${r.unmatched.length - 10} more` : ''}`)
    } catch {
      failed = true // one database that is away must not keep the stop from the others
      console.error(`${b.id}: FAILED. The database did not answer or refused.`)
    } finally { await db.$disconnect() }
  }
  if (failed) process.exitCode = 1
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
