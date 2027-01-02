// ZP-1676: does everything add up for one business? Server only; reads and changes nothing. The lines hold numbers of bills and
// payments and amounts, never a name, a phone number or a customer.
import type { PrismaClient } from '@prisma/client'
import { replay } from '@/lib/studio/credits'
import { owed, readBills, stateOf } from './bills'
import type { BillLine, Granted } from './bill'
import { planDay } from './service'
import { destinationOf, handRefunds, tidyReference } from './payment-once'

export interface Reconciled {
  /** Something does not add up: stop and look. */
  wrong: string[]
  /** A person must decide or do something. */
  look: string[]
  billed: number
  paid: number
  returned: number
  waiting: number
  bills: number
  credits: { available: number; held: number; bought: number; byHand: number; used: number; back: number }
  /** Every payment number counted here: on a bill (with where the money went) or by hand (destination null). */
  references: { reference: string; number: string; paidTo: string; destination: string | null; cents?: number; currency?: string; day?: string; returned?: boolean; part?: { back: number; of: number }; backRefs?: string[] }[]
}
const LONG = 2 * 86_400_000

export async function reconcile(db: PrismaClient, now = Date.now()): Promise<Reconciled> {
  // One moment for everything, so a payment written during the check cannot look like a mistake.
  return db.$transaction(async (tx) => {
    const today = planDay(new Date(now)), bills = await readBills(tx), entries = await tx.studioEntry.findMany({ orderBy: { id: 'asc' } }), changes = await tx.servicePlanChange.findMany(), account = await tx.studioAccount.findUniqueOrThrow({ where: { id: 1 } }), sum = await replay(tx)
    const wrong: string[] = [], look: string[] = [], r = { billed: 0, paid: 0, returned: 0, waiting: 0 }, references: Reconciled['references'] = []
    if (sum.available !== account.available || sum.held !== account.held) wrong.push(`Credits: the balance says ${account.available} and ${account.held} set aside; its journal says ${sum.available} and ${sum.held}.`)
    if (account.available < 0 || account.held < 0) wrong.push('Credits: a balance is below zero.')
    const expectedFunds = new Set<string>(), expectedChanges = new Set<string>()
    for (const b of bills) {
      const state = stateOf(b, today), lines = b.lines as unknown as BillLine[], paid = b.entries.find((e) => e.kind === 'PAID'), back = b.entries.find((e) => e.kind === 'RETURNED')
      if (state !== 'cancelled') r.billed += b.cents
      if (lines.reduce((n, l) => n + l.cents, 0) !== b.cents) wrong.push(`${b.number}: its lines do not add up to its amount.`)
      if (['open', 'said', 'late'].includes(state)) r.waiting += b.cents
      const told = b.entries.filter((e) => e.kind === 'SAID_PAID').at(-1), refused = b.entries.filter((e) => e.kind === 'REFUSED').at(-1)
      if (state === 'said' && now - told!.createdAt.getTime() > LONG) look.push(`${b.number}: the owner said on ${told!.createdAt.toISOString().slice(0, 10)} that it is paid. Find the money.`)
      if (refused && !paid) look.push(`${b.number}: money ${refused.reference} did not fit. ${refused.note}`)
      if (refused && paid && refused.reference !== paid.reference) look.push(`${b.number}: a second payment ${refused.reference} came for it. Give it back or make another bill.`)
      if (!paid) continue
      r.paid += b.cents
      { const a = (b.payTo as unknown as { id: string; to: string; holder: string }[]).find((x) => x.id === paid.paidTo); references.push({ reference: tidyReference(paid.reference!), number: b.number, paidTo: paid.paidTo ?? '', destination: a ? destinationOf(a.to, a.holder) : `?${paid.paidTo ?? ''}`, cents: paid.cents ?? b.cents, currency: paid.currency ?? 'USD', day: paid.paidOn?.toISOString().slice(0, 10), returned: !!back }) }
      if (paid.cents !== b.cents || paid.currency !== b.currency) wrong.push(`${b.number}: the payment and the bill are not the same.`)
      if (back) r.returned += b.cents
      const granted = paid.granted as unknown as Granted[]
      for (const [i, l] of lines.entries()) {
        if (l.kind === 'credits') {
          expectedFunds.add(`bill-${b.number}`)
          const e = entries.find((x) => x.eventId === `bill-${b.number}`)
          if (e?.kind !== 'FUND' || e.available !== l.credits) wrong.push(`${b.number}: paid, but its ${l.credits} credits are not in the journal.`)
          const owes = back ? owed(back.granted) : 0, taken = entries.find((x) => x.eventId === `bill-${b.number}-back`)
          if (back && (taken ? -taken.available : 0) + owes !== l.credits) wrong.push(`${b.number}: its money went back, but its credits do not add up.`)
          // Credits that came back later (a charge undone, credits set aside and not used) were taken for this bill.
          const since = entries.filter((x) => x.kind === 'REFUND' && x.eventId.startsWith(`bill-${b.number}-back-`)).reduce((n, x) => n - x.available, 0)
          if (since > owes) wrong.push(`${b.number}: ${since} credits were taken back for it after its money went back, and only ${owes} were missing.`)
          if (owes) look.push(`${b.number}: its money went back after ${owes} of its credits were used or set aside${since ? `; ${since} came back and were taken since, ${owes - since} are still not paid for` : ''}.`)
        } else if (l.kind !== 'setup') {
          expectedChanges.add(`${l.service} ${b.number}`)
          const c = changes.find((x) => x.service === l.service && x.reference === b.number), g = granted[i]
          if (!c || !('service' in g) || c.kind !== (l.kind === 'period' ? 'PAID' : 'PLAN')) wrong.push(`${b.number}: paid, but ${l.service} did not get it.`)
          if (back && !changes.some((x) => x.service === l.service && x.reference === `${b.number} back`)) wrong.push(`${b.number}: its money went back, but ${l.service} kept it.`)
        }
      }
    }
    // Something given for a bill that is not paid.
    for (const e of entries) if (e.eventId.startsWith('bill-') && e.kind === 'FUND' && !expectedFunds.has(e.eventId)) wrong.push(`${e.eventId}: credits without a paid bill.`)
    for (const c of changes) if (c.reference?.startsWith('V-') && c.kind !== 'RETURNED' && !expectedChanges.has(`${c.service} ${c.reference}`)) wrong.push(`${c.reference}: ${c.service} got something without a paid bill.`)
    const hand = entries.filter((e) => e.kind === 'FUND' && !e.eventId.startsWith('bill-')), byHand = hand.reduce((n, e) => n + e.available, 0), handDays = changes.filter((c) => c.kind === 'PAID' && !c.reference?.startsWith('V-')).length
    if (hand.length) look.push(`${byHand} credits were added by hand, without a bill (${hand.length} time${hand.length === 1 ? '' : 's'}).`)
    if (handDays) look.push(`Website days were written down by hand, without a bill (${handDays} time${handDays === 1 ? '' : 's'}).`)
    // What is set aside for each product: never below zero, and not for long.
    const drafts = new Map<number, { held: number; at: number }>()
    for (const e of entries) if (e.draftId !== null) { const d = drafts.get(e.draftId) ?? { held: 0, at: 0 }; drafts.set(e.draftId, { held: d.held + e.held, at: e.createdAt.getTime() }) }
    for (const [id, d] of drafts) {
      if (d.held < 0) wrong.push(`Product ${id}: more credits were used than were set aside.`)
      else if (d.held > 0 && now - d.at > LONG) look.push(`Product ${id}: ${d.held} credits are set aside since ${new Date(d.at).toISOString().slice(0, 10)}.`)
    }
    const unsure = await tx.studioAttempt.count({ where: { OR: [{ outcome: 'UNKNOWN' }, { outcome: 'STARTED', startedAt: { lt: new Date(now - LONG) } }] } })
    if (unsure) look.push(`${unsure} request${unsure === 1 ? '' : 's'} to the AI never got an answer. The shop paid nothing for them; ask the AI company (server/studio-costs.ts).`)
    const of = (kind: string, field: 'available' | 'held') => entries.filter((e) => e.kind === kind).reduce((n, e) => n + e[field], 0)
    for (const c of changes) if (c.kind === 'PAID' && c.reference && !c.reference.startsWith('V-')) references.push({ reference: tidyReference(c.reference), number: 'a website, by hand', paidTo: '', destination: null })
    // Credits paid by hand and paid back in money under the same number, all of them (studio-credits.ts refund): the
    // payment went back, and the statement is expected to show that.
    const refunds = await handRefunds(tx), bought = new Map<string, number>()
    for (const e of hand) if (/^fund-/i.test(e.eventId)) {
      const reference = tidyReference(e.eventId.slice(5)), mine = refunds.filter((x) => x.payment === reference), back = mine.reduce((n, x) => n + x.credits, 0)
      bought.set(reference, (bought.get(reference) ?? 0) + e.available)
      if (back > e.available) wrong.push(`Payment ${reference} bought ${e.available} credits by hand and ${back} were paid back. That is more than it bought.`)
      references.push({ reference, number: 'credits, by hand', paidTo: '', destination: null, ...(back === e.available ? { returned: true } : back > 0 ? { part: { back, of: e.available } } : {}), ...(back > 0 ? { backRefs: mine.flatMap((x) => (x.own ? [x.own] : [])) } : {}) })
    }
    // A refund that names no payment that bought credits here takes credits that belong to other payments.
    for (const x of refunds) if (!bought.has(x.payment)) wrong.push(`Refund ${x.eventId}: ${x.credits} credits were paid back against payment ${x.payment}, which bought no credits by hand here.`)
    for (const x of entries) if (x.kind === 'REFUND' && !/^(refund-|part-refund-)/i.test(x.eventId) && !/^bill-.+-back(-.+)?$/.test(x.eventId)) wrong.push(`Refund ${x.eventId}: ${0 - x.available} credits were paid back and it does not say for which payment.`)
    return { wrong, look, ...r, bills: bills.length, credits: { available: account.available, held: account.held, bought: of('FUND', 'available') - byHand, byHand, used: 0 - of('CHARGE', 'held') - of('REVERSAL', 'available'), back: 0 - of('REFUND', 'available') }, references }
  }, { isolationLevel: 'RepeatableRead' })
}
