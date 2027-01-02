// ZP-1666: writes Studio credits for one business, after somebody at Vyra has checked the money. There is no way to do this
// from the app. The reference is the payment's own number: the same one is never counted twice.
//   npx tsx server/studio-credits.ts requests          who asked for credits, and what they have to pay
//   npx tsx server/studio-credits.ts <business id> <fund|reversal> <credits> <reference> <who>
//   npx tsx server/studio-credits.ts <business id> refund <credits> <number of the payment paid back> <who> [number of the refund]
// A refund names the payment that bought the credits; all its refunds together are never more than it bought.
import { PrismaClient } from '@prisma/client'
import { post, readBalance, replay } from '../src/lib/studio/credits'
import { answerRequest, openRequest } from '../src/lib/studio/requests'
import { fundByHand, refundByHand } from '../src/lib/plans/payment-once'
import { readDirectory } from './directory'
import { claimPayment } from './payment-claims'

const WHAT = ['fund', 'refund', 'reversal']
async function requests() {
  let count = 0
  for (const b of readDirectory(process.env)) {
    const db = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
    try {
      const r = await openRequest(db)
      if (r) { count++; console.log(`${b.id} | ${b.name} | ${r.credits} credits, $${r.usd.toFixed(2)} | asked ${r.at.slice(0, 10)}\n  After the money is checked: npx tsx server/${r.bill ? `bills.ts ${b.id} paid ${r.bill} ${r.usd.toFixed(2)} USD <account> <day> <payment number> <who>` : `studio-credits.ts ${b.id} fund ${r.credits} <reference> <who>`}`) }
    } catch { process.exitCode = 1; console.log(`${b.id}: COULD NOT BE READ`) } finally { await db.$disconnect() }
  }
  console.log(`${count} request(s).`)
}
async function main() {
  if (process.argv[2] === 'requests' && process.argv.length === 3) return requests()
  const [id, what, credits, reference, who, own, ...more] = process.argv.slice(2)
  const entry = readDirectory(process.env).find((b) => b.id === id)
  if (!entry || !WHAT.includes(what) || !/^\d+$/.test(credits ?? '') || !reference?.trim() || !who?.trim() || more.length || (own !== undefined && (what !== 'refund' || !own.trim()))) throw new Error('Use: requests, or <business id> <fund|reversal> <credits> <reference> <who>, or <business id> refund <credits> <payment number> <who> [refund number]')
  if (what === 'fund' && process.env.VYRA_BILLING) throw new Error('Payments are checked against a bill: use server/bills.ts.')
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try {
    // Money coming in goes through the rule "one payment number counts once for the whole business" (payment-once.ts).
    const { repeated } = what === 'fund' ? await claimPayment(readDirectory(process.env), id, reference, null, (stillHeld) => fundByHand(db, Number(credits), reference, who.trim(), stillHeld)) 
      : what === 'refund' ? await refundByHand(db, Number(credits), reference, own?.trim() || null, who.trim())
      : await post(db, 'REVERSAL', Number(credits), `reversal-${reference.trim()}`, who.trim())
    const other = what === 'fund' && !repeated ? await answerRequest(db, Number(credits)) : null
    // Balance and journal are read at one and the same moment: another payment written between two readings is no fault.
    const [now, r] = await db.$transaction(async (tx) => [await tx.studioAccount.findUniqueOrThrow({ where: { id: 1 } }), await replay(tx)] as const, { isolationLevel: 'RepeatableRead' }), b = await readBalance(db)
    if (r.available !== now.available || r.held !== now.held) throw new Error('The balance does not match its journal. Stop and look at it.')
    console.log(`${repeated ? 'Already written before; nothing changed. ' : ''}${id}: ${b.available} credits, ${b.held} set aside.`)
    if (other) console.log(`LOOK AT THIS: the owner asked for ${other} credits, not ${credits}. Their request stays open.`)
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
