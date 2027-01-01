// ZP-1676, ZP-992: Vyra's bills to one business, in its own database. Server only, and only on a server with several businesses.
// A bill is asked for by the owner and written once. Money is checked by a person at Vyra (server/bills.ts): only when the bill,
// the amount, the currency, the account and the day are right does the payment switch on what the bill says, in one step.
// Anything else switches on nothing and is written down. The same payment again changes nothing.
import { Prisma, type PrismaClient } from '@prisma/client'
import { addShopDays, HARARE_OFFSET_MS, isShopDay, shopDayDate, storedShopDay } from '@/lib/shop-day'
import { postIn, takeCreditsBack } from '@/lib/studio/credits'
import { answerRequest, openRequest } from '@/lib/studio/requests'
import { WebsiteError } from '@/lib/website/error'
import { readWebsites } from '@/lib/websites/store'
import { BIGGER_DAYS, biggerCents, CURRENCY, daysFrom, lineText, periodCents, periodEnd, SETUP, type Account, type BillLine, type Billing, type BillState, type BillTerms, type BillView, type Granted, type Seller, type SetupLevel } from './bill'
import { dayText } from './day-text'
import { billPaidBy, byHand, destinationOf, onePayment, sameDestination, tidyReference, type StillHeld } from './payment-once'
import { paidPeriods } from './periods'
import { changeIn, NEW_PLAN, planDay, readPlans, type StoredPlan } from './service'
import { STUDIO_TERMS, WEBSITE_TERMS } from './agreement'
import { planState, STUDIO, websiteService } from './stages'
import { isTier, MONTHS, rank, tierOf, tierOn, type Months, type Tier } from './tiers'

type Tx = Prisma.TransactionClient
type Db = PrismaClient | Tx

/** Who sends the bill and where money may arrive. `test`: the bill says that nobody should pay it. */
export interface BillingSetup { seller: Seller; accounts: Account[]; test: boolean }
/** VYRA_BILLING, or null when it is not set: then there are no bills. A mistake in it stops the caller; nothing is guessed. */
export function billingSetup(env: NodeJS.ProcessEnv = process.env): BillingSetup | null {
  if (!env.VYRA_BILLING?.trim()) return null
  const bad = (why: string) => new Error(`VYRA_BILLING is not right: ${why}`)
  let v: { seller?: Partial<Seller>; accounts?: Partial<Account>[]; test?: unknown }
  try { v = JSON.parse(env.VYRA_BILLING) } catch { throw bad('it is not JSON.') }
  const text = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= 200
  if (!text(v?.seller?.name) || !text(v.seller.address)) throw bad('seller needs a name and an address.')
  if (!Array.isArray(v.accounts) || !v.accounts.length) throw bad('accounts needs at least one account.')
  const accounts = v.accounts.map((a): Account => {
    if (!text(a?.id) || !/^[a-z0-9-]+$/.test(a.id) || !text(a.name) || !text(a.to) || !text(a.holder)) throw bad('each account needs id, name, to and holder.')
    return { id: a.id, name: a.name, to: a.to, holder: a.holder }
  })
  if (new Set(accounts.map((a) => a.id)).size !== accounts.length) throw bad('two accounts have the same id.')
  // Two names for one place would let one payment look like two (payment-once.ts destinationOf).
  for (const [i, a] of accounts.entries()) for (const b of accounts.slice(0, i)) if (sameDestination(destinationOf(a.to), destinationOf(b.to))) throw bad('two accounts lead to the same place.')
  if (typeof v.test !== 'boolean') throw bad('test must be true or false.')
  return { seller: { name: v.seller.name, address: v.seller.address }, accounts, test: v.test }
}

export interface Buyer { id: string; name: string; hosts: Record<string, string> }
const PREFIX = 'V'
export const billPrefix = (businessId: string): string => `${PREFIX}-${businessId.toUpperCase()}-`
const localDay = (d: Date): string => new Date(d.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10)
/** Payment numbers are compared without spaces and small letters: "mp 12.ab" is "MP12.AB". */
export { tidyReference }

// ─── Reading ──────────────────────────────────────────────────────────────────

const withEntries = { entries: { orderBy: { id: 'asc' } } } as const
type Stored = Prisma.VyraBillGetPayload<{ include: { entries: true } }>
const linesOf = (b: { lines: Prisma.JsonValue }) => b.lines as unknown as BillLine[]
const entry = (b: Stored, kind: string) => b.entries.find((e) => e.kind === kind)
export function stateOf(b: Stored, today: string): BillState {
  if (entry(b, 'RETURNED')) return 'returned'
  if (entry(b, 'PAID')) return 'paid'
  if (entry(b, 'CANCELLED')) return 'cancelled'
  if (entry(b, 'SAID_PAID')) return 'said'
  return b.payBy && today > storedShopDay(b.payBy) ? 'late' : 'open'
}
/** Waiting for money. One whose days to pay have passed no longer stands in the way of a new one. */
const waits = (b: Stored, today: string): boolean => ['open', 'said'].includes(stateOf(b, today))
export const readBills = (db: Db): Promise<Stored[]> => db.vyraBill.findMany({ orderBy: { id: 'desc' }, include: withEntries })

export function viewOf(b: Stored, today: string, test: boolean): BillView {
  const paid = entry(b, 'PAID'), returned = entry(b, 'RETURNED'), granted = (paid?.granted ?? []) as unknown as Granted[], accounts = b.payTo as unknown as Account[]
  return {
    number: b.number, state: stateOf(b, today), day: localDay(b.createdAt), buyer: b.buyer, seller: { name: (b.seller as unknown as Seller).name, address: (b.seller as unknown as Seller).address }, terms: ((b.seller as { terms?: BillTerms[] } | null)?.terms ?? []), payTo: accounts, cents: b.cents, test,
    lines: linesOf(b).map((l, i) => ({ text: lineText(l, granted[i]), cents: l.cents })), payBy: b.payBy && storedShopDay(b.payBy),
    paid: paid ? { day: storedShopDay(paid.paidOn!), reference: paid.reference!, to: accounts.find((a) => a.id === paid.paidTo)?.name ?? '' } : null,
    returnedOn: returned ? localDay(returned.createdAt) : null,
  }
}
export async function ownerBills(db: Db, today = planDay()): Promise<Billing | null> {
  const setup = billingSetup()
  return setup && { test: setup.test, bills: (await readBills(db)).map((b) => viewOf(b, today, setup.test)) }
}

// ─── Working out a bill ───────────────────────────────────────────────────────

/** What the owner asks for. `setup` only somebody at Vyra can write. */
export type Want =
  | { kind: 'period'; months: Months; websites: { service: string; tier: Tier }[] }
  | { kind: 'bigger'; service: string; tier: Tier }
  | { kind: 'setup'; service: string; level: SetupLevel }
  | { kind: 'credits' }

/** Checks what came from a phone or a command line. */
export function readWant(v: unknown): Want {
  const o = (v ?? {}) as Record<string, unknown>, no = (words: string) => new WebsiteError(400, words)
  if (o.kind === 'credits') return { kind: 'credits' }
  if (o.kind === 'setup') { if (typeof o.service !== 'string' || !Object.hasOwn(SETUP, String(o.level))) throw no('Choose assisted or managed.'); return { kind: 'setup', service: o.service, level: o.level as SetupLevel } }
  if (o.kind === 'bigger') { if (typeof o.service !== 'string' || !isTier(o.tier)) throw no('Choose a plan.'); return { kind: 'bigger', service: o.service, tier: o.tier } }
  if (o.kind !== 'period') throw no('Choose what to pay for.')
  if (!MONTHS.includes(o.months as Months)) throw no('Choose 1, 3, 6 or 12 months.')
  const websites = (Array.isArray(o.websites) ? o.websites : []) as { service?: unknown; tier?: unknown }[]
  if (!websites.length) throw no('Choose at least one website and its plan.')
  if (websites.some((w) => typeof w?.service !== 'string' || !isTier(w.tier)) || new Set(websites.map((w) => w.service)).size !== websites.length) throw no('Choose one plan for each website.')
  return { kind: 'period', months: o.months as Months, websites: websites as { service: string; tier: Tier }[] }
}

/** The days a payment gives. After the days that are paid already; from today when the website is offline, so nobody pays for closed days. */
function nextPeriod(plan: StoredPlan, months: Months, isPrivate: boolean, today: string): { from: string; to: string } {
  const goesOn = plan.paidUntil !== null && (isPrivate || planState(plan, today).online)
  const from = goesOn ? addShopDays(plan.paidUntil!, 1) : today
  return { from, to: periodEnd(from, months) }
}

async function work(tx: Tx, buyer: Buyer, want: Want, today: string): Promise<{ lines: BillLine[]; payBy: string | null; creditRequestId: number | null }> {
  if (want.kind === 'credits') {
    const r = await openRequest(tx)
    if (!r) throw new WebsiteError(409, 'Ask for credits first, under "Add with AI".')
    return { lines: [{ kind: 'credits', credits: r.credits, cents: Math.round(r.usd * 100) }], payBy: null, creditRequestId: r.id }
  }
  const websites = await readWebsites(tx, buyer.hosts), plans = await readPlans(tx)
  const site = (service: string) => { const w = websites.find((x) => websiteService(x.id) === service); if (!w) throw new WebsiteError(404, 'Website not found'); return w }
  const planOf = (service: string) => plans.get(service) ?? NEW_PLAN
  if (want.kind === 'setup') return { lines: [{ kind: 'setup', service: want.service, name: site(want.service).name, level: want.level, cents: SETUP[want.level].cents }], payBy: null, creditRequestId: null }

  if (want.kind === 'bigger') {
    const w = site(want.service), plan = planOf(want.service), has = tierOn(plan, today), speak = 'Please speak to Vyra about a bigger plan.'
    if (!has || plan.trial || !plan.paidUntil || (w.open && plan.paidUntil < today)) throw new WebsiteError(409, `${w.name} has no paid plan that runs now. Choose the plan you want when you pay for the next period.`)
    if (rank(want.tier) <= rank(has)) throw new WebsiteError(409, `${w.name} has the ${tierOf(has).name} plan. Choose a bigger one. A smaller plan begins with your next payment.`)
    const periods = await paidPeriods(tx, want.service)
    // Days that a person at Vyra wrote down without a bill have no known price.
    const last = periods.map((p) => p.to).sort().at(-1)
    if (!last || (w.open && (last < today || last > plan.paidUntil))) throw new WebsiteError(409, speak)
    if (await tx.servicePlanChange.findFirst({ where: { service: want.service, kind: 'PAID', paidUntil: { gte: shopDayDate(today) }, OR: [{ reference: null }, { NOT: { reference: { startsWith: `${PREFIX}-` } } }] } })) throw new WebsiteError(409, speak)
    const payBy = addShopDays(today, BIGGER_DAYS - 1), cents = biggerCents(plan, want.tier, w.open ? payBy : '', periods)
    if (cents <= 0) throw new WebsiteError(409, `Only a few days are left. Choose the ${tierOf(want.tier).name} plan when you pay for the next period.`)
    return { lines: [{ kind: 'bigger', service: want.service, name: w.name, tier: want.tier, was: has, from: today, to: plan.paidUntil, cents }], payBy, creditRequestId: null }
  }

  // The first website pays the full price and the others 20% less: in this bill, or next to one that is paid at the full price.
  const full = async (service: string) => { const p = planOf(service), w = site(service); return !p.trial && p.paidUntil !== null && (!w.open || planState(p, today).online) && !(await paidPeriods(tx, service)).at(-1)?.second }
  let hasFull = false
  for (const w of websites) if (!want.websites.some((x) => x.service === websiteService(w.id)) && (await full(websiteService(w.id)))) hasFull = true
  const lines: BillLine[] = []
  for (const w of websites) {
    const chosen = want.websites.find((x) => x.service === websiteService(w.id))
    if (!chosen) continue
    const plan = planOf(chosen.service), days = nextPeriod(plan, want.months, !w.open, today)
    if (plan.nextTier && plan.nextFrom! > today && plan.nextFrom! < days.from && chosen.tier !== tierOn(plan, days.from)) throw new WebsiteError(409, `${w.name} changes to ${tierOf(plan.nextTier).name} on ${dayText(plan.nextFrom!)}. Choose that plan now, and another one after that day.`)
    if (daysFrom(today, days.to) > 400) throw new WebsiteError(409, `${w.name} is paid until ${dayText(plan.paidUntil!)}. That is far ahead. Pay for fewer months, or later.`)
    const second = hasFull
    hasFull = true
    lines.push({ kind: 'period', service: chosen.service, name: w.name, tier: chosen.tier, months: want.months, second, ...days, onOpening: !w.open, cents: periodCents(chosen.tier, want.months, second) })
  }
  if (lines.length !== want.websites.length) throw new WebsiteError(404, 'Website not found')
  return { lines, payBy: null, creditRequestId: null }
}
const total = (lines: BillLine[]) => lines.reduce((n, l) => n + l.cents, 0)

export interface Price { lines: { text: string; cents: number }[]; cents: number; payBy: string | null }
export async function priceOf(db: PrismaClient, buyer: Buyer, want: Want, today = planDay()): Promise<Price> {
  const { lines, payBy } = await db.$transaction((tx) => work(tx, buyer, want, today))
  return { lines: lines.map((l) => ({ text: lineText(l), cents: l.cents })), cents: total(lines), payBy }
}

/** Writes the bill. `seen` is the price that was on the screen. One bill at a time waits for each website, and one for credits. */
export async function makeBill(db: PrismaClient, buyer: Buyer, want: Want, actor: string, seen?: number, today = planDay()): Promise<string> {
  const setup = billingSetup()
  if (!setup) throw new WebsiteError(409, 'Bills are not ready yet. Please speak to Vyra.')
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(1676, 1)`
    const { lines, payBy, creditRequestId } = await work(tx, buyer, want, today), cents = total(lines)
    if (creditRequestId !== null) { const has = await tx.vyraBill.findUnique({ where: { creditRequestId } }); if (has) return has.number }
    if (seen !== undefined && seen !== cents) throw new WebsiteError(409, 'The price changed. Look at it again.')
    const about = (l: BillLine) => (l.kind === 'period' || l.kind === 'bigger' ? l.service : l.kind === 'setup' ? `setup ${l.service}` : null), mine = lines.map(about)
    const other = (await readBills(tx)).find((b) => waits(b, today) && linesOf(b).some((l) => about(l) !== null && mine.includes(about(l))))
    if (other) throw new WebsiteError(409, `Bill ${other.number} is still waiting. Pay it, or cancel it first.`, { number: other.number })
    const id = ((await tx.vyraBill.aggregate({ _max: { id: true } }))._max.id ?? 0) + 1, number = `${billPrefix(buyer.id)}${String(id).padStart(4, '0')}`
    // ZP-1556: which words this bill is made under, and the owner's yes to them where there is one, kept with the bill for good.
    const terms: BillTerms[] = []
    for (const l of lines) {
      const service = l.kind === 'credits' ? STUDIO : l.service, version = l.kind === 'credits' ? STUDIO_TERMS.version : WEBSITE_TERMS.version
      if (terms.some((t) => t.about === service)) continue
      const yes = await tx.serviceAgreement.findFirst({ where: { service, version }, orderBy: { id: 'desc' } })
      terms.push({ about: service, version, agreed: yes ? { by: yes.agreedBy, on: localDay(yes.createdAt) } : null })
    }
    await tx.vyraBill.create({ data: { id, number, buyer: buyer.name, seller: { ...setup.seller, terms } as unknown as Prisma.InputJsonValue, payTo: setup.accounts.map((a) => ({ ...a })), lines: lines as unknown as Prisma.InputJsonValue, cents, currency: CURRENCY, payBy: payBy ? shopDayDate(payBy) : null, creditRequestId, askedBy: actor } })
    return number
  })
}

/** The bill, locked until the transaction ends. */
async function take(tx: Tx, number: string): Promise<Stored | null> {
  await tx.$queryRaw`SELECT 1 FROM "VyraBill" WHERE number = ${number} FOR UPDATE`
  return tx.vyraBill.findUnique({ where: { number }, include: withEntries })
}

/** The owner does not want it. After the owner said it is paid, only Vyra can cancel it. */
export const cancelBill = (db: PrismaClient, number: string, actor: string, vyra = false): Promise<void> => db.$transaction(async (tx) => {
  const b = await take(tx, number)
  if (!b) throw new WebsiteError(404, 'Bill not found')
  if (entry(b, 'CANCELLED')) return
  if (entry(b, 'PAID')) throw new WebsiteError(409, 'This bill is paid.')
  if (entry(b, 'SAID_PAID') && !vyra) throw new WebsiteError(409, 'You told us that you paid this bill. Please speak to Vyra.')
  await tx.vyraBillEntry.create({ data: { billId: b.id, kind: 'CANCELLED', actor } })
  if (b.creditRequestId !== null) await tx.studioCreditRequest.updateMany({ where: { id: b.creditRequestId, endedAt: null }, data: { endedAt: new Date(), ending: 'TAKEN_BACK' } })
})

const MOST_TOLD = 5
/** The owner says that they paid, with the number of the payment. It switches on nothing: a person looks for the money. */
export const sayPaid = async (db: PrismaClient, number: string, reference: unknown, actor: string): Promise<void> => {
  const ref = typeof reference === 'string' ? tidyReference(reference) : ''
  if (ref.length < 4 || ref.length > 60) { const words = 'Write the number that is in your payment message.'; throw new WebsiteError(400, words, { fieldErrors: { reference: words } }) }
  return db.$transaction(async (tx) => {
    const b = await take(tx, number)
    if (!b) throw new WebsiteError(404, 'Bill not found')
    if (entry(b, 'PAID')) return
    if (entry(b, 'CANCELLED')) throw new WebsiteError(409, 'This bill was cancelled. If you paid it, please speak to Vyra.')
    const told = b.entries.filter((e) => e.kind === 'SAID_PAID')
    if (told.at(-1)?.reference === ref) return
    if (told.length >= MOST_TOLD) throw new WebsiteError(409, 'You told us already. Please speak to Vyra.')
    await tx.vyraBillEntry.create({ data: { billId: b.id, kind: 'SAID_PAID', reference: ref, actor } })
  })
}

// ─── The money ────────────────────────────────────────────────────────────────

export interface Money { number: string; cents: number; currency: string; paidTo: string; paidOn: string; reference: string }

/** Why this money does not pay this bill, or null. */
async function wrong(tx: Tx, b: Stored, m: Money, reference: string, today: string): Promise<string | null> {
  if (entry(b, 'CANCELLED')) return 'The bill was cancelled.'
  if (entry(b, 'PAID')) return 'The bill was already paid with another payment.'
  // Compared as it is typed today, so a number kept from before with a dash or a dot in it counts too.
  { const other = await billPaidBy(tx, reference); if (other && other !== b.number) return 'This payment already paid another bill.' }
  if (m.currency !== b.currency) return `The bill is in ${b.currency}, not ${m.currency}.`
  if (m.cents !== b.cents) return `The bill is for ${(b.cents / 100).toFixed(2)}, not ${(m.cents / 100).toFixed(2)}.`
  if (!(b.payTo as unknown as Account[]).some((a) => a.id === m.paidTo)) return `The money went to "${m.paidTo}". That is not an account on the bill.`
  if (m.paidOn > today) return 'The day the money arrived has not come yet.'
  if (m.paidOn < localDay(b.createdAt)) return 'The money arrived before the bill was made.'
  if (b.payBy && m.paidOn > storedShopDay(b.payBy)) return `The price was good until ${storedShopDay(b.payBy)}. Make a new bill.`
  if (await tx.vyraBillEntry.findFirst({ where: { kind: 'PAID', reference } })) return 'This payment already paid another bill.'
  const hand = await byHand(tx, reference) // any website of this business, or credits; old untidy references too
  if (hand.plans.length || hand.fund) return 'This payment was already written down by hand.'
  return null
}

async function grant(tx: Tx, b: Stored, l: BillLine, actor: string, today: string): Promise<Granted | null> {
  if (l.kind === 'setup') return null
  if (l.kind === 'credits') {
    await postIn(tx, 'FUND', l.credits, `bill-${b.number}`, actor)
    await answerRequest(tx, l.credits)
    return { credits: l.credits }
  }
  const note = `USD ${(l.cents / 100).toFixed(2)}`
  if (l.kind === 'bigger') {
    await changeIn(tx, l.service, actor, (now) => {
      if (tierOn(now, today) !== l.was || now.paidUntil !== l.to) throw new WebsiteError(409, `The plan of ${l.name} changed after the bill was made. Nothing was switched on.`)
      return { kind: 'PLAN', reference: b.number, note: `${tierOf(l.tier).name}, ${note}`, plan: { ...now, tier: l.tier, nextTier: null, nextFrom: null } }
    })
    return { service: l.service, tier: l.tier, from: today, to: l.to }
  }
  const site = await tx.website.findUnique({ where: { id: l.service.slice('website:'.length) }, select: { openedAt: true } })
  if (!site) throw new WebsiteError(409, `${l.name} is not there any more. Nothing was switched on.`)
  let days = { from: l.from, to: l.to }
  await changeIn(tx, l.service, actor, (now) => {
    days = nextPeriod(now, l.months, !site.openedAt, today)
    const has = tierOn(now, days.from), later = days.from > today && !now.trial && tierOn(now, today) !== null && has !== l.tier
    if (later && now.nextTier && now.nextFrom! > today && now.nextFrom! < days.from) throw new WebsiteError(409, `The plan of ${l.name} changed after the bill was made. Nothing was switched on.`)
    const tier = later ? { tier: tierOn(now, today), nextTier: l.tier, nextFrom: days.from } : has === l.tier && !now.trial ? {} : { tier: l.tier, nextTier: null, nextFrom: null }
    return { kind: 'PAID', reference: b.number, note, plan: { ...now, ...tier, paidUntil: days.to, trial: false, stoppedOn: null, noticeOn: null } }
  })
  return { service: l.service, tier: l.tier, ...days, ...(site.openedAt ? {} : { onOpening: true }) }
}

/** Money somebody has seen in Vyra's account. All of the bill is switched on, or nothing. Refused money is written down too. */
export async function settle(db: PrismaClient, businessId: string, m: Money, actor: string, today = planDay(), stillHeld?: StillHeld): Promise<{ repeated: boolean; granted: Granted[] }> {
  const reference = tidyReference(m.reference)
  if (reference.length < 4) throw new WebsiteError(400, 'Write the number of the payment.')
  if (!Number.isInteger(m.cents) || m.cents <= 0 || !isShopDay(m.paidOn)) throw new WebsiteError(400, 'Write the amount as 54.00 and the day as 2027-01-31.')
  if (!m.number.startsWith(billPrefix(businessId))) throw new WebsiteError(409, `Bill ${m.number} is not a bill of ${businessId}.`)
  const refuse = (billId: number, why: string) => db.vyraBillEntry.create({ data: { billId, kind: 'REFUSED', reference, cents: m.cents, currency: m.currency.slice(0, 10), paidTo: m.paidTo.slice(0, 60), paidOn: shopDayDate(m.paidOn), note: why, actor } })
  let billId = 0
  try {
    return await db.$transaction(async (tx) => {
      // One payment is looked at by one person at a time, whichever bill or by-hand note it is for (service.ts takes the same lock).
      await onePayment(tx, reference)
      const b = await take(tx, m.number)
      if (!b) throw new WebsiteError(404, `There is no bill ${m.number}.`)
      billId = b.id
      const before = entry(b, 'PAID')
      if (before && tidyReference(before.reference ?? '') === reference) {
        if (before.cents !== m.cents || before.currency !== m.currency || before.paidTo !== m.paidTo || (before.paidOn && storedShopDay(before.paidOn) !== m.paidOn)) throw new WebsiteError(409, 'This payment was already written down with other details.')
        return { repeated: true, granted: before.granted as unknown as Granted[] }
      }
      const why = await wrong(tx, b, m, reference, today)
      if (why) throw new WebsiteError(409, why)
      const granted: (Granted | null)[] = []
      for (const l of linesOf(b)) granted.push(await grant(tx, b, l, actor, today))
      await tx.vyraBillEntry.create({ data: { billId: b.id, kind: 'PAID', reference, cents: m.cents, currency: m.currency, paidTo: m.paidTo, paidOn: shopDayDate(m.paidOn), granted: granted.map((g) => g ?? {}) as unknown as Prisma.InputJsonValue, actor } })
      // The last thing before this is kept: the holds on this payment in the other businesses are still there (payment-claims.ts).
      await stillHeld?.()
      return { repeated: false, granted: granted.filter((g) => g !== null) }
    }, { timeout: 20_000 })
  } catch (error) {
    // The database's own guard (one payment pays one bill) says the same as the check above, in the same plain words.
    const e = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target ?? error.message).includes('reference') ? new WebsiteError(409, 'This payment already paid another bill.') : error
    if (billId && e instanceof WebsiteError) { await refuse(billId, e.message); throw new WebsiteError(e.status, `${e.message} Nothing was switched on. This is written down.`) }
    throw e
  }
}

/** Money that was refused before it reached `settle` (it was counted at another business) is written on the bill too. */
export async function noteRefused(db: PrismaClient, businessId: string, m: Money, why: string, actor: string): Promise<void> {
  if (!m.number.startsWith(billPrefix(businessId))) return
  const b = await db.vyraBill.findUnique({ where: { number: m.number }, select: { id: true } })
  if (b) await db.vyraBillEntry.create({ data: { billId: b.id, kind: 'REFUSED', reference: tidyReference(m.reference), cents: m.cents, currency: m.currency.slice(0, 10), paidTo: m.paidTo.slice(0, 60), paidOn: isShopDay(m.paidOn) ? shopDayDate(m.paidOn) : null, note: why.slice(0, 300), actor } })
}

/**
 * The money went back, by Vyra or by the bank. What the bill gave goes back once: its days, its bigger plan, and the credits that
 * are still there. Credits already used stay used and are named, for a person to talk about. No product or photo is touched.
 */
export async function giveBack(db: PrismaClient, businessId: string, number: string, why: string, actor: string, today = planDay()): Promise<{ repeated: boolean; owes: number }> {
  if (!why.trim()) throw new WebsiteError(400, 'Say why.')
  if (!number.startsWith(billPrefix(businessId))) throw new WebsiteError(409, `Bill ${number} is not a bill of ${businessId}.`)
  return db.$transaction(async (tx) => {
    const b = await take(tx, number), paid = b && entry(b, 'PAID'), before = b && entry(b, 'RETURNED')
    if (!b) throw new WebsiteError(404, `There is no bill ${number}.`)
    if (!paid) throw new WebsiteError(409, 'This bill was never paid.')
    if (before) return { repeated: true, owes: owed(before.granted) }
    const granted = paid.granted as unknown as Granted[], out: object[] = []
    let owes = 0
    for (const [i, l] of linesOf(b).entries()) {
      const g = granted[i], reference = `${number} back`
      if (l.kind === 'credits') { const some = await takeCreditsBack(tx, l.credits, `bill-${number}-back`, actor); owes += l.credits - some; out.push({ credits: some, owes: l.credits - some }); continue }
      if (l.kind === 'setup' || !('service' in g)) { out.push({}); continue }
      await changeIn(tx, l.service, actor, (now) => {
        const has = tierOn(now, today)
        const plan = l.kind === 'bigger'
          ? { ...now, ...(has === l.tier ? { tier: l.was } : {}) }
          : { ...now, paidUntil: now.paidUntil && addShopDays(now.paidUntil, -(daysFrom(g.from, g.to) + 1)), ...(now.nextFrom === g.from ? { nextTier: null, nextFrom: null } : {}) }
        return { kind: 'RETURNED', reference, note: why, plan }
      })
      out.push(g)
    }
    await tx.vyraBillEntry.create({ data: { billId: b.id, kind: 'RETURNED', note: why, granted: out as Prisma.InputJsonValue, actor } })
    return { repeated: false, owes }
  }, { timeout: 20_000 })
}
/** Credits that were used before their money went back. */
export const owed = (granted: Prisma.JsonValue): number => (Array.isArray(granted) ? granted : []).reduce<number>((n, g) => n + ((g as { owes?: number } | null)?.owes ?? 0), 0)
