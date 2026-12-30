// ZP-1678, ZP-1560: for the person who runs Vyra: how each business is doing, on one screen. It reads only, and prints counts, days
// and amounts: no names, no products, no customers. Use it on the first day of a website, and for the review of the first customer.
//   npx tsx server/results.ts [business id] [days, 1 to 90; without it 30]
import { PrismaClient } from '@prisma/client'
import { MOST_DAYS, readResults } from '../src/lib/plans/results'
import { readDirectory } from './directory'

const usd = (n: number) => (n < 0 ? `-$${(-n).toFixed(2)}` : `$${n.toFixed(2)}`)
const time = (h: number | null) => (h === null ? 'not yet' : h < 48 ? `${h} hours` : `${Math.round(h / 24)} days`)

async function main() {
  const args = process.argv.slice(2)
  const days = /^\d+$/.test(args.at(-1) ?? '') ? Number(args.pop()) : 30
  if (args.length > 1) throw new Error('Use: results.ts [business id] [days]')
  if (days < 1 || days > MOST_DAYS) throw new Error(`Choose 1 to ${MOST_DAYS} days: visits are not kept longer.`)
  const list = readDirectory(process.env).filter((b) => !args[0] || b.id === args[0])
  if (!list.length) throw new Error(`There is no business "${args[0]}".`)
  for (const b of list) {
    const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    try {
      const r = await readResults(db, days), s = r.studio, m = r.money, lines = [`${b.id}, ${r.from} to ${r.to}`]
      for (const w of r.websites) {
        lines.push(`  website ${w.id}`)
        lines.push(`    first product      ${time(w.hoursToFirstProduct)}${w.hoursToFirstProduct === null ? '' : ' after the website was made'}`)
        lines.push(`    open to customers  ${time(w.hoursToOpen)}${w.opened ? ' after the website was made' : ''}`)
        lines.push(`    products shown     ${w.products}`)
        lines.push(`    visits             ${w.last.visits}, and ${w.last.asked} taps on WhatsApp`)
        if (w.firstDay) lines.push(`    ${w.firstDay.over ? 'first 24 hours    ' : 'since it opened   '} ${w.firstDay.visits} visits, ${w.firstDay.asked} taps on WhatsApp`)
      }
      if (!r.websites.length) lines.push('  no website yet')
      lines.push('  since the beginning')
      lines.push(`    AI photos          ${s.started} products started: ${s.accepted} accepted, ${s.thrownAway} thrown away, ${s.open} open`)
      lines.push(`    cost of the AI     ${usd(s.costUsd)}${s.estimatedUsd ? `, of which ${usd(s.estimatedUsd)} is an estimate` : ''}${s.costPerAcceptedUsd === null ? '' : `; ${usd(s.costPerAcceptedUsd)} for each accepted product`}`)
      lines.push(`    credits used       ${usd(s.creditsUsd)}`)
      lines.push(`    help from Vyra     asked ${r.help.asked} times, ${r.help.visits} visits, ${r.help.changes} changes`)
      lines.push(`    bills              ${usd(m.paidUsd)} paid, ${usd(m.returnedUsd)} given back, ${usd(m.waitingUsd)} waiting`)
      lines.push(`    paid, less the AI  ${usd(m.paidUsd - m.returnedUsd - s.costUsd)}`)
      lines.push(`    database           ${r.databaseMb} MB`)
      if (m.wrong || m.look) lines.push(`  LOOK AT THIS: ${m.wrong} do not add up, ${m.look} need a person. Run: server/bills.ts check`)
      console.log(lines.join('\n'))
    } catch {
      process.exitCode = 1 // one database that is away must not hide the others
      console.error(`${b.id}: FAILED. The database did not answer or refused.`)
    } finally { await db.$disconnect() }
  }
  console.log('\nNot known here, so ask and write it down: WhatsApp messages that really arrived, hours of help, the share of the hosting.')
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
