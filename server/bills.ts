// ZP-1676, ZP-992: Vyra's bills. For the person at Vyra who looks for the money; the app itself never says that money arrived.
// Nothing here takes money. docs/deployment/vyra-bills.md
//   npx tsx server/bills.ts list                                              bills that wait for money
//   npx tsx server/bills.ts check                                             does everything add up, for every business
//   npx tsx server/bills.ts statement <file.csv> <account> [<account>]        is every counted payment on the statement of these accounts
//   npx tsx server/bills.ts <business> show
//   npx tsx server/bills.ts <business> paid <bill> <amount, e.g. 54.00> <currency> <account> <day the money arrived> <payment number> <who>
//   npx tsx server/bills.ts <business> returned <bill> <why> <who>            the money went back
//   npx tsx server/bills.ts <business> distinct <payment number> <other business> <this receipt> <their receipt> <who>
//                                                                             two different receipts were seen for a held number
//   npx tsx server/bills.ts <business> make <1|3|6|12 months> <website>=<plan> [<website>=<plan>] <who>
//   npx tsx server/bills.ts <business> bigger <website> <plan> <who>
//   npx tsx server/bills.ts <business> setup <website> <assisted|managed> <who>
//   npx tsx server/bills.ts <business> cancel <bill> <who>
import { readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { money, type BillView } from '../src/lib/plans/bill'
import { billingSetup, cancelBill, giveBack, makeBill, noteRefused, readBills, readWant, settle, viewOf } from '../src/lib/plans/bills'
import { reconcile } from '../src/lib/plans/reconcile'
import { matchStatement, readStatement, type Counted } from '../src/lib/plans/statement'
import { planDay } from '../src/lib/plans/service'
import { websiteService } from '../src/lib/plans/stages'
import { WebsiteError } from '../src/lib/website/error'
import { readDirectory, type DirectoryEntry } from './directory'
import { destinationOf, sameDestination, tidyReference } from '../src/lib/plans/payment-once'
import { Claimed, claimPayment, reviewDistinct, reviewsOf } from './payment-claims'

const USE = 'Use: list, check, statement <file> <accounts>, or <business> show|paid|returned|distinct|make|bigger|setup|cancel ... See the top of server/bills.ts.'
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
    const sum = { paid: 0, returned: 0, waiting: 0 }, lines: { id: string; head: string; wrong: string[]; look: string[] }[] = []
    const counted: { business: string; reference: string; number: string; destination: string | null }[] = [], reviews: { by: string; reference: string; business: string; use: string; reviewer: string }[] = []
    let bad = false, count = 0
    for (const b of businesses) {
      await withDb(b, async (db) => {
        if (id === 'list') {
          for (const x of (await readBills(db)).reverse()) { const v = viewOf(x, today, false); if (['open', 'said', 'late'].includes(v.state)) { count++; console.log(`${b.id} | ${show(v, x.entries.filter((e) => e.kind === 'SAID_PAID').at(-1)?.reference)}`) } }
          return
        }
        const r = await reconcile(db), c = r.credits
        for (const p of r.references) counted.push({ business: b.id, ...p })
        for (const v of await reviewsOf(db)) reviews.push({ by: b.id, ...v, reference: tidyReference(v.reference) })
        sum.paid += r.paid; sum.returned += r.returned; sum.waiting += r.waiting
        lines.push({ id: b.id, head: `${b.id}: %s | ${r.bills} bills, ${money(r.billed)} | paid ${money(r.paid)}, went back ${money(r.returned)}, waiting ${money(r.waiting)}\n    credits: ${c.bought} bought + ${c.byHand} by hand - ${c.used} used - ${c.back} back = ${c.available} left + ${c.held} set aside`, wrong: r.wrong, look: r.look })
        if (c.bought + c.byHand - c.used - c.back !== c.available + c.held) bad = true
      }).catch(() => { bad = true; lines.push({ id: b.id, head: `${b.id}: COULD NOT BE READ`, wrong: [], look: [] }) })
    }
    // One payment number counted at two businesses: the same destination is never right; anything else needs a written review
    // of two different receipts (payment-claims.ts). Said at the business that counted it later in this list.
    for (let i = 0; i < counted.length; i++) for (let j = 0; j < i; j++) {
      const a = counted[j], p = counted[i], line = lines.find((l) => l.id === p.business)
      if (a.business === p.business || a.reference !== p.reference || !line) continue
      // A review counts for exactly what it was written for: a bill by its number; a by-hand line by its business.
      const covers = (v: typeof reviews[number], by: string, other: typeof a) => v.by === by && v.business === other.business && (other.destination === null ? !v.use.startsWith('bill:') : v.use === `bill:${other.number}`)
      const review = reviews.find((v) => v.reference === p.reference && (covers(v, p.business, a) || covers(v, a.business, p)))
      if (sameDestination(a.destination, p.destination)) line.wrong.push(`Payment ${p.reference} paid ${p.number} and also ${a.number} of ${a.business}, into the same account.`)
      else if (!review) line.wrong.push(`Payment ${p.reference} was counted for ${p.number} and also for ${a.number} of ${a.business}, and nobody has written down two different receipts.`)
      else line.look.push(`payment number ${p.reference} was counted for ${p.number} and also for ${a.number} of ${a.business}. ${review.reviewer} wrote down two different receipts.`)
    }
    for (const l of lines) {
      console.log(l.head.replace('%s', l.wrong.length ? 'DOES NOT ADD UP' : 'adds up'))
      for (const w of l.wrong) console.log(`    WRONG: ${w}`)
      for (const x of l.look) console.log(`    look: ${x}`)
      if (l.wrong.length) bad = true
    }
    console.log(id === 'list' ? `${count} bill(s) wait.` : `All: paid ${money(sum.paid)}, went back ${money(sum.returned)}, waiting ${money(sum.waiting)}. ${bad ? 'STOP AND LOOK.' : 'Everything adds up.'}`)
    if (bad) process.exitCode = 1
    return
  }
  if (id === 'statement' && what && rest.length && rest.every((a) => /^[a-z0-9-]+$/.test(a))) {
    // ZP-1676: what was counted as paid, against an account statement (src/lib/plans/statement.ts). Reads only.
    const lines = readStatement(readFileSync(what, 'utf8'), today), counted: Counted[] = []
    let unread = false
    for (const b of businesses) await withDb(b, async (db) => { for (const p of (await reconcile(db)).references) counted.push({ business: b.id, what: p.destination === null ? p.number : `bill ${p.number}`, reference: p.reference, account: p.destination === null ? null : p.paidTo, cents: p.cents ?? null, currency: p.currency ?? null, day: p.day ?? null, returned: p.returned , ...(p.part ? { part: p.part } : {}), ...(p.backRefs ? { backRefs: p.backRefs } : {}) }) }).catch(() => { unread = true; console.log(`${b.id}: COULD NOT BE READ`) })
    // The accounts this statement covers are named by the person, so that an account with no line at all is not skipped.
    const r = matchStatement(lines, counted, rest)
    for (const w of r.wrong) console.log(`WRONG: ${w}`)
    for (const l of r.look) console.log(`look: ${l}`)
    console.log(`${lines.length} statement line(s), ${counted.length} counted payment(s), ${r.matched} matched${r.notJudged ? `, ${r.notJudged} NOT JUDGED (counted into accounts that were not named)` : ''}. ${r.wrong.length || unread ? 'STOP AND LOOK.' : r.notJudged ? `Every counted payment into ${rest.join(', ')} stands on the statement. The others were not looked at.` : 'Every counted payment stands on the statement.'}`)
    if (r.wrong.length || unread) process.exitCode = 1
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
      // Where the money went, as printed on this bill: two names for one destination are one account.
      const onBill = ((await readBills(db)).find((x) => x.number === m.number)?.payTo as unknown as { id: string; to: string; holder: string }[] | undefined)?.find((a) => a.id === paidTo)
      const { repeated } = await claimPayment(businesses, id, reference, onBill ? destinationOf(onBill.to, onBill.holder) : `?${paidTo}`, (stillHeld) => settle(db, id, m, who, undefined, stillHeld)).catch(async (e: unknown) => { if (e instanceof Claimed) await noteRefused(db, id, m, e.message, who).catch(() => null); throw e })
      if (repeated) console.log('Already written before; nothing changed.')
      return one(db, number.toUpperCase())
    }
    if (what === 'distinct' && rest.length === 5) {
      const r = await reviewDistinct(businesses, id, rest[0], rest[1], rest[2], rest[3], who)
      console.log(`${r.repeated ? 'Already written before; nothing changed.' : 'Written down.'} ${who} has seen two different receipts for payment ${rest[0]}: one for ${id}, one for ${rest[1]} (${r.uses.join('; ')}). Now write the payment down again. If it went into the same account as theirs, it stays refused.`)
      return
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
