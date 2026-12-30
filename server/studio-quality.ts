// ZP-1623: for the person who runs Vyra: how good the Studio's work was, by the version of its instructions. It reads only,
// and shows no picture, no words and no product. Compare a new version with the old one here before keeping it.
//   npx tsx server/studio-quality.ts [YYYY-MM]
import { PrismaClient } from '@prisma/client'
import { readQuality } from '../src/lib/studio/checks'
import { readDirectory } from './directory'

async function main() {
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(process.argv[2] ?? new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 7))
  if (!month) throw new Error('Use: studio-quality.ts [YYYY-MM]')
  const at = (m: number) => new Date(Date.UTC(Number(month[1]), m, 1) - 2 * 3600_000), m = Number(month[2]) - 1
  for (const b of readDirectory(process.env)) {
    const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    try {
      const all = Object.entries(await readQuality(db, at(m), at(m + 1)))
      console.log(`${b.id} ${month[0]}${all.length ? '' : ': nothing was checked'}`)
      for (const [versions, q] of all) {
        console.log(`  ${versions}
    looked at          ${q.looked}: ${q.passed} right, ${q.look} for the owner to look at, ${q.refused} refused
    found              ${Object.entries(q.codes).sort((x, y) => y[1] - x[1]).map(([c, n]) => `${c} ${n}`).join(', ') || 'nothing'}
    the owner judged   ${q.judged}: ${q.missed} wrong that the check had passed, ${q.alarms} right that it had marked${q.sameModel ? `\n    LOOK AT THIS: ${q.sameModel} were checked by the same model that made them` : ''}`)
      }
    } catch {
      process.exitCode = 1
      console.error(`${b.id}: FAILED. The database did not answer or refused.`)
    } finally { await db.$disconnect() }
  }
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
