// ZP-1676, ZP-992: Vyra's bills. For the person at Vyra who looks for the money; the app itself never says that money arrived.
// Nothing here takes money. docs/deployment/vyra-bills.md
//   npx tsx server/bills.ts list                                              bills that wait for money
//   npx tsx server/bills.ts check                                             does everything add up, for every business
//   npx tsx server/bills.ts <business> show
//   npx tsx server/bills.ts <business> paid <bill> <amount, e.g. 54.00> <currency> <account> <day the money arrived> <payment number> <who>
//   npx tsx server/bills.ts <business> returned <bill> <why> <who>            the money went back
//   npx tsx server/bills.ts <business> make <1|3|6|12 months> <website>=<plan> [<website>=<plan>] <who>
//   npx tsx server/bills.ts <business> bigger <website> <plan> <who>
//   npx tsx server/bills.ts <business> setup <website> <assisted|managed> <who>
//   npx tsx server/bills.ts <business> cancel <bill> <who>
import { PrismaClient } from '@prisma/client'
import { money, type BillView } from '../src/lib/plans/bill'
import { billingSetup, cancelBill, giveBack, makeBill, noteRefused, readBills, readWant, settle, viewOf } from '../src/lib/plans/bills'
import { reconcile } from '../src/lib/plans/reconcile'
import { planDay } from '../src/lib/plans/service'
import { websiteService } from '../src/lib/plans/stages'
import { WebsiteError } from '../src/lib/website/error'
import { readDirectory, type DirectoryEntry } from './directory'
import { Claimed, claimPayment } from './payment-claims'

const USE = 'Use: list, check, or <business> show|paid|returned|make|bigger|setup|cancel ... See the top of server/bills.ts.'
async function withDb<T>(entry: DirectoryEntry, does: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try { return await does(db) } finally { await db.$disconnect() }
}
const STATE: Record<BillView['state'], string> = { open: 'waits for money', said: 'THE OWNER SAYS IT IS PAID', late: 'its days to pay have passed', paid: 'paid', returned: 'the money went back', cancelled: 'cancelled' }
const show = (v: BillView, said?: string | null) => `${v.number} | ${money(v.cents)} | ${v.day} | ${STATE[v.state]}${said ? `, payment ${said}` : ''}${v.payBy ? ` | to be paid by ${v.payBy}` : ''}${v.paid ? ` | ${v.paid.day}, ${v.paid.to}, ${v.paid.reference}` : ''}${v.lines.map((l) => `\n    ${l.text}: ${money(l.cents)}`).join('')}`
const centsOf = (s: string): number => { if (!/^\d{1,6}\.\d\d$/.test(s)) throw new Error('Write the amount with cents, as 54.00.'); return Math.round(Number(s) * 100) }

async function main() {
  const [id, what, ...rest] = process.argv.slice(2).map((a) => a.trim()), businesses = readDirectory(process.env), today = planDay()
  if ((id === 'list' || id === 'check') && !what) {
    const seen = new Map<string, string>(), sum = { paid: 0, returned: 0, waiting: 0 }
    let bad = false, count = 0
    for (const b of businesses) {
      await withDb(b, async (db) => {
        if (id === 'list') {
          for (const x of (await readBills(db)).reverse()) { const v = viewOf(x, today, false); if (['open', 'said', 'late'].includes(v.state)) { count++; console.log(`${b.id} | ${show(v, x.entries.filter((e) => e.kind === 'SAID_PAID').at(-1)?.reference)}`) } }
          return
        }
        const r = await reconcile(db), c = r.credits
        for (const p of r.references) {
          for (const [key, other] of seen) { const [ref, account] = key.split('\n'); if (ref !== p.reference) continue; if (account === p.paidTo) r.wrong.push(`Payment ${p.reference} into ${p.paidTo} paid ${p.number} and also ${other}.`); else r.look.push(`payment number ${p.reference} paid ${p.number} (into ${p.paidTo}) and also ${other} (into ${account}). Two payments can have one number in two accounts: see both in the statements.`) }
          seen.set(`${p.reference}\n${p.paidTo}`, p.number)
        }
        sum.paid += r.paid; sum.returned += r.returned; sum.waiting += r.waiting
        console.log(`${b.id}: ${r.wrong.length ? 'DOES NOT ADD UP' : 'adds up'} | ${r.bills} bills, ${money(r.billed)} | paid ${money(r.paid)}, went back ${money(r.returned)}, waiting ${money(r.waiting)}\n    credits: ${c.bought} bought + ${c.byHand} by hand - ${c.used} used - ${c.back} back = ${c.available} left + ${c.held} set aside`)
        for (const w of r.wrong) console.log(`    WRONG: ${w}`)
        for (const l of r.look) console.log(`    look: ${l}`)
        if (r.wrong.length || c.bought + c.byHand - c.used - c.back !== c.available + c.held) bad = true
      }).catch(() => { bad = true; console.log(`${b.id}: COULD NOT BE READ`) })
    }
    console.log(id === 'list' ? `${count} bill(s) wait.` : `All: paid ${money(sum.paid)}, went back ${money(sum.returned)}, waiting ${money(sum.waiting)}. ${bad ? 'STOP AND LOOK.' : 'Everything adds up.'}`)
    if (bad) process.exitCode = 1
    return
  }
  const entry = businesses.find((b) => b.id === id)
  if (!entry || rest.some((r) => !r)) throw new Error(USE)
  const buyer = { id: entry.id, name: entry.name, hosts: entry.websites }, who = rest.at(-1)!
  const site = (w: string) => { if (!Object.hasOwn(entry.websites, w)) throw new Error(`${id} has no website ${w}. It has: ${Object.keys(entry.websites).join(', ') || 'none'}.`); return websiteService(w) }
  const one = async (db: PrismaClient, number: string) => { const b = (await readBills(db)).find((x) => x.number === number); if (b) console.log(`${id} | ${show(viewOf(b, today, false))}`) }
  await withDb(entry, async (db) => {
    if (what === 'show' && !rest.length) { for (const b of await readBills(db)) { console.log(show(viewOf(b, today, false))); for (const e of b.entries) if (e.kind === 'REFUSED') console.log(`    refused: ${((e.cents ?? 0) / 100).toFixed(2)} ${e.currency}, ${e.reference}: ${e.note}`) } return }
    if (what === 'paid' && rest.length === 7) {
      const [number, amount, currency, paidTo, paidOn, reference] = rest, m = { number: number.toUpperCase(), cents: centsOf(amount), currency: currency.toUpperCase(), paidTo, paidOn, reference }
      // One payment switches on one business. Each has its own database, so every one is locked and asked first: payment-claims.ts.
      const { repeated } = await claimPayment(businesses, id, reference, paidTo, () => settle(db, id, m, who)).catch(async (e: unknown) => { if (e instanceof Claimed) await noteRefused(db, id, m, e.message, who).catch(() => null); throw e })
      if (repeated) console.log('Already written before; nothing changed.')
      return one(db, number.toUpperCase())
    }
    if (what === 'returned' && rest.length === 3) {
      const { repeated, owes } = await giveBack(db, id, rest[0].toUpperCase(), rest[1], who)
      if (repeated) console.log('Already written before; nothing changed.')
      if (owes) console.log(`LOOK AT THIS: ${owes} credits of this bill were already used. Talk to the owner.`)
      return one(db, rest[0].toUpperCase())
    }
    if (what === 'cancel' && rest.length === 2) { await cancelBill(db, rest[0].toUpperCase(), who, true); return one(db, rest[0].toUpperCase()) }
    const make = async (want: unknown) => { if (!billingSetup()) throw new Error('VYRA_BILLING is not set, so there are no bills.'); return one(db, await makeBill(db, buyer, readWant(want), who)) }
    if (what === 'make' && rest.length >= 3) return make({ kind: 'period', months: Number(rest[0]), websites: rest.slice(1, -1).map((x) => { const [w, tier] = x.split('='); return { service: site(w), tier } }) })
    if (what === 'bigger' && rest.length === 3) return make({ kind: 'bigger', service: site(rest[0]), tier: rest[1] })
    if (what === 'setup' && rest.length === 3) return make({ kind: 'setup', service: site(rest[0]), level: rest[1] })
    throw new Error(USE)
  })
}
main().catch((e: unknown) => { console.error(e instanceof WebsiteError || (e instanceof Error && !e.name.startsWith('PrismaClient')) ? e.message : 'The database refused.'); process.exit(1) })
