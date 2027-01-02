// ZP-1676, ZP-992: Vyra's bills, against DATABASE_URL. Made-up accounts; no money moves anywhere.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { after, beforeEach, test } from 'node:test'
import prisma from '../src/lib/db'
import { biggerCents, lineText, periodCents, periodEnd, type PaidPeriod } from '../src/lib/plans/bill'
import { billingSetup, cancelBill, giveBack, makeBill, ownerBills, priceOf, readBills, readWant, sayPaid, settle, stateOf, type Want } from '../src/lib/plans/bills'
import { syncMessages } from '../src/lib/plans/message-store'
import { reconcile } from '../src/lib/plans/reconcile'
import { choosePlan, NEW_PLAN, pay, planDay, readPlans, startOnOpening, startTrial, stop, trialState } from '../src/lib/plans/service'
import { MONTHS } from '../src/lib/plans/tiers'
import { addShopDays, shopDayDate } from '../src/lib/shop-day'
import { charge, owedNow, post, readBalance, release, reserve, undoUncorrected } from '../src/lib/studio/credits'
import { askForCredits, openRequest } from '../src/lib/studio/requests'

const SETUP = { seller: { name: 'Vyra (made up)', address: '1 Example Road, Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }, { id: 'bank', name: 'Bank', to: '000111', holder: 'Vyra Example' }], test: true }
process.env.VYRA_BILLING = JSON.stringify(SETUP)
const HOSTS = { s: 's.example', t: 't.example' }, BUYER = { id: 'shop-a', name: 'Shop A', hosts: HOSTS }, S = 'website:s', T = 'website:t', today = planDay()
const clear = async () => {
  await prisma.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "StudioCreditRequest", "StudioEntry", "ServiceAgreement" RESTART IDENTITY CASCADE')
  await prisma.ownerMessage.deleteMany()
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 0, held: 0, monthlyLimit: null } })
  await prisma.website.deleteMany({ where: { id: { in: ['s', 't'] } } })
}
beforeEach(async () => {
  await clear()
  for (const [i, id] of ['s', 't'].entries()) await prisma.website.create({ data: { id, name: id === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
})
after(async () => { await clear(); await prisma.$disconnect() })
const refusal = (words: RegExp) => (e: { status?: number; message: string }) => e.status !== undefined && words.test(e.message)
const make = (want: Want, on = today) => makeBill(prisma, BUYER, want, 'tendai', undefined, on)
const one = (service: string, tier: 'essential' | 'plus' | 'premium', months: 1 | 3 | 6 | 12 = 1): Want => ({ kind: 'period', months, websites: [{ service, tier }] })
let n = 0
const money = async (number: string, over: object = {}) => ({ number, cents: (await readBills(prisma)).find((b) => b.number === number)!.cents, currency: 'USD', paidTo: 'ecocash', paidOn: today, reference: `MP${++n}.TEST`, ...over })
const paid = async (number: string, over: object = {}, on = today) => settle(prisma, 'shop-a', await money(number, over), 'desk', on)
const planOf = async (service: string) => (await readPlans(prisma)).get(service)
const addsUp = async () => { const r = await reconcile(prisma); assert.deepEqual(r.wrong, []); return r }

test('a period ends the day before the same day of a later month, and never skips one', () => {
  const ends = [['2027-01-01', 1, '2027-01-31'], ['2027-01-15', 1, '2027-02-14'], ['2027-01-31', 1, '2027-02-28'], ['2027-01-30', 1, '2027-02-28'], ['2027-03-01', 1, '2027-03-31'], ['2028-01-31', 1, '2028-02-29'], ['2027-12-15', 1, '2028-01-14'], ['2027-01-01', 12, '2027-12-31'], ['2027-11-30', 3, '2028-02-29']] as const
  for (const [from, months, to] of ends) assert.equal(periodEnd(from, months), to, `${from} + ${months}`)
})
test('the prices are the offer’s: two Plus websites are $54 a month and $558 a year', () => {
  assert.equal(periodCents('plus', 1, false) + periodCents('plus', 1, true), 54_00); assert.equal(periodCents('plus', 12, false) + periodCents('plus', 12, true), 558_00)
  assert.deepEqual(MONTHS.map((m) => periodCents('essential', m, false)), [15_00, 42_75, 81_00, 153_00])
})
test('a bigger plan costs the difference for the days that are left, with the same discount', () => {
  const p: PaidPeriod = { from: '2027-01-01', to: '2027-01-31', months: 1, second: false, onOpening: false }, plan = { ...NEW_PLAN, tier: 'essential' as const }
  assert.equal(biggerCents(plan, 'plus', '2027-01-01', [p]), 15_00); assert.equal(biggerCents(plan, 'plus', '2027-01-17', [p]), Math.floor((1500 * 15) / 31)); assert.equal(biggerCents(plan, 'plus', '2027-01-31', [p]), Math.floor(1500 / 31)); assert.equal(biggerCents(plan, 'plus', '2027-02-01', [p]), 0)
  assert.equal(biggerCents(plan, 'premium', '2027-01-01', [{ ...p, second: true }]), 40_00 - 12_00)
  // A month that is paid ahead counts too, there from its own smaller plan.
  const next = { ...p, from: '2027-02-01', to: '2027-02-28' }
  assert.equal(biggerCents({ ...plan, tier: 'plus', nextTier: 'essential', nextFrom: '2027-02-01' }, 'premium', '2027-01-31', [p, next]), Math.floor(2000 / 31 + 3500))
})
test('one bill for two websites: the second costs 20% less, and paying it switches on both, once', async () => {
  const want: Want = { kind: 'period', months: 1, websites: [{ service: T, tier: 'plus' }, { service: S, tier: 'plus' }] }, price = await priceOf(prisma, BUYER, want)
  assert.equal(price.cents, 54_00); assert.deepEqual(price.lines.map((l) => l.cents), [30_00, 24_00]); assert.match(price.lines[1].text, /^Tech: Plus plan, 1 month, .* to .*\. Second website, 20% less$/)
  await assert.rejects(makeBill(prisma, BUYER, want, 'tendai', 53_00), refusal(/price changed/))
  const number = await makeBill(prisma, BUYER, want, 'tendai', 54_00); assert.equal(number, 'V-SHOP-A-0001')
  await assert.rejects(make(one(S, 'plus')), refusal(/V-SHOP-A-0001 is still waiting/))
  assert.equal(await prisma.servicePlan.count(), 0, 'a bill switches on nothing')
  const m = await money(number), all = await Promise.all([1, 2, 3].map(() => settle(prisma, 'shop-a', m, 'desk')))
  assert.equal(all.filter((r) => !r.repeated).length, 1); assert.equal(await prisma.vyraBillEntry.count(), 1); assert.equal(await prisma.servicePlanChange.count(), 2)
  for (const s of [S, T]) assert.deepEqual([(await planOf(s))!.tier, (await planOf(s))!.paidUntil], ['plus', periodEnd(today, 1)])
  assert.equal((await settle(prisma, 'shop-a', { ...m, reference: ` ${m.reference.toLowerCase()} ` }, 'desk')).repeated, true, 'the same payment, typed another way')
  const r = await addsUp(); assert.deepEqual([r.paid, r.waiting, r.look], [54_00, 0, []])
  // The next period begins after the paid days, and the discount stays where it was.
  const again = await priceOf(prisma, BUYER, want); assert.deepEqual(again.lines.map((l) => l.cents), [30_00, 24_00]); assert.equal((await priceOf(prisma, BUYER, one(T, 'plus'))).cents, 24_00); assert.equal((await priceOf(prisma, BUYER, one(S, 'plus'))).cents, 30_00)
  await paid(await make(one(S, 'plus'))); assert.equal((await planOf(S))!.paidUntil, periodEnd(addShopDays(periodEnd(today, 1), 1), 1)); assert.equal((await planOf(T))!.paidUntil, periodEnd(today, 1), 'the other website is not touched')
  assert.equal(await makeBill(prisma, BUYER, { kind: 'setup', service: S, level: 'assisted' }, 'desk'), 'V-SHOP-A-0003')
})
test('wrong shop, bill, amount, currency, account, day or payment: nothing is switched on, and it is written down', async () => {
  const number = await make(one(S, 'essential')), other = await make(one(T, 'essential'))
  await assert.rejects(async () => settle(prisma, 'shop-b', await money(number), 'desk'), refusal(/not a bill of shop-b/)); await assert.rejects(settle(prisma, 'shop-a', { ...(await money(number)), number: 'V-SHOP-A-0099' }, 'desk'), refusal(/no bill V-SHOP-A-0099/))
  for (const [over, words] of [[{ cents: 14_99 }, /for 15\.00, not 14\.99\. Nothing was switched on/], [{ cents: 15_01 }, /not 15\.01/], [{ currency: 'ZWG' }, /in USD, not ZWG/], [{ paidTo: 'friend' }, /"friend".*not an account on the bill/], [{ paidOn: addShopDays(today, 1) }, /not come yet/], [{ paidOn: addShopDays(today, -1) }, /before the bill was made/]] as const) await assert.rejects(paid(number, over), refusal(words))
  assert.equal(await prisma.vyraBillEntry.count({ where: { kind: 'REFUSED' } }), 6); assert.equal(await prisma.servicePlan.count(), 0); assert.equal(await trialState(prisma, S), 'trial')
  const r = await addsUp(); assert.equal(r.paid, 0); assert.match(r.look[0], new RegExp(`${number}: money MP\\d+TEST did not fit`))
  await paid(number, { reference: 'ONE-PAYMENT' }); await assert.rejects(paid(other, { reference: 'one-payment' }), refusal(/already paid another bill/)); await assert.rejects(paid(number, { reference: 'SECOND-ONE' }), refusal(/already paid with another payment/))
  await assert.rejects(paid(number, { reference: 'ONE-PAYMENT', paidTo: 'bank' }), refusal(/other details/))
  assert.ok((await addsUp()).look.some((l) => /SECOND-?ONE/.test(l) || /ONE-?PAYMENT/.test(l)))
  await pay(prisma, T, addShopDays(today, 9), 'eco-77', 'USD 15.00', 'desk'); await assert.rejects(paid(other, { reference: 'ECO-77' }), refusal(/by hand/))
  await cancelBill(prisma, other, 'tendai'); await cancelBill(prisma, other, 'tendai'); await assert.rejects(paid(other), refusal(/was cancelled/)); await assert.rejects(cancelBill(prisma, number, 'tendai'), refusal(/is paid/))
  await assert.rejects(prisma.vyraBill.updateMany({ data: { cents: 1 } }), /never edited/); await assert.rejects(prisma.vyraBillEntry.deleteMany(), /never edited/)
})
test('late but online goes on from the last paid day; offline begins today; a stopped or trial website comes back', async () => {
  const set = (days: number, more = {}) => prisma.servicePlan.upsert({ where: { service: S }, create: { service: S, tier: 'plus', paidUntil: shopDayDate(addShopDays(today, days)), ...more }, update: { paidUntil: shopDayDate(addShopDays(today, days)), stoppedOn: null, trial: false, tier: 'plus', ...more } })
  const from = async () => (await priceOf(prisma, BUYER, one(S, 'plus'))).lines[0].text
  const day = (k: string) => lineText({ kind: 'period', service: S, name: 'Style', tier: 'plus', months: 1, second: false, from: k, to: periodEnd(k, 1), onOpening: false, cents: 1 })
  await set(-3); assert.equal(await from(), day(addShopDays(today, -2))); await set(-8); assert.equal(await from(), day(today)); await set(5); assert.equal(await from(), day(addShopDays(today, 6)))
  await set(5); await stop(prisma, S, 'tendai'); assert.equal(await from(), day(addShopDays(today, 6))); await set(-1, { stoppedOn: shopDayDate(addShopDays(today, -2)) }); assert.equal(await from(), day(today))
  // The bill was made while it was late; the money came after it went offline: the days begin when it comes back.
  await set(-3); const number = await make(one(S, 'plus')); await set(-20); await paid(number); assert.equal((await planOf(S))!.paidUntil, periodEnd(today, 1))
  assert.match((await ownerBills(prisma))!.bills[0].lines[0].text, new RegExp(day(today).split(', ')[2]))
})
test('paying during the trial keeps the free days; a smaller plan waits for its period, a bigger one is paid by the day', async () => {
  await startTrial(prisma, S, 'desk'); await paid(await make(one(S, 'plus'))); const start = addShopDays(today, 14); let p = (await planOf(S))!
  assert.deepEqual([p.trial, p.tier, p.paidUntil], [false, 'plus', periodEnd(start, 1)])
  await assert.rejects(make({ kind: 'bigger', service: S, tier: 'essential' }), refusal(/Choose a bigger one/)); await assert.rejects(make({ kind: 'bigger', service: T, tier: 'plus' }), refusal(/no paid plan that runs now/))
  const before = (await planOf(S))!, number = await make({ kind: 'bigger', service: S, tier: 'premium' }), [bill] = await readBills(prisma)
  assert.equal(bill.cents, 20_00, 'the paid month has not begun, so all of its difference'); assert.equal((await planOf(S))!.tier, 'plus', 'not before the payment')
  await assert.rejects(paid(number, { paidOn: addShopDays(today, 3) }, addShopDays(today, 3)), refusal(/price was good until/)); assert.equal(stateOf((await readBills(prisma))[0], addShopDays(today, 3)), 'late')
  await paid(number, { paidOn: addShopDays(today, 2) }, addShopDays(today, 3)); p = (await planOf(S))!; assert.deepEqual([p.tier, p.paidUntil], ['premium', before.paidUntil])
  await paid(await make(one(S, 'essential'))); p = (await planOf(S))!; assert.deepEqual([p.tier, p.nextTier, p.nextFrom], ['premium', 'essential', addShopDays(before.paidUntil!, 1)])
  await assert.rejects(make(one(S, 'plus')), refusal(/changes to Essential on/)); await addsUp()
})
test('a plan that changed after the bill was made: the payment switches on nothing at all', async () => {
  await paid(await make(one(S, 'essential'))); const number = await make({ kind: 'bigger', service: S, tier: 'plus' }); await choosePlan(prisma, S, 'premium', 'desk')
  await assert.rejects(paid(number), refusal(/changed after the bill was made.*written down/)); assert.equal((await planOf(S))!.tier, 'premium'); assert.equal(stateOf((await readBills(prisma))[0], today), 'open')
  await prisma.servicePlan.update({ where: { service: S }, data: { tier: 'essential' } })
  // Days written down by hand have no known price, so a person works it out.
  await pay(prisma, S, addShopDays(periodEnd(today, 1), 9), 'HAND-1', 'USD 5.00', 'desk'); await assert.rejects(priceOf(prisma, BUYER, { kind: 'bigger', service: S, tier: 'plus' }), refusal(/speak to Vyra/))
})
test('a private website uses none of its paid days before it opens', async () => {
  await prisma.website.update({ where: { id: 's' }, data: { openedAt: null, openedBy: null } }); await startTrial(prisma, T, 'desk'); assert.equal(await trialState(prisma, S), 'none')
  const early = addShopDays(today, -50), number = await makeBill(prisma, BUYER, one(S, 'plus'), 'tendai', undefined, early); await prisma.$executeRawUnsafe('ALTER TABLE "VyraBill" DISABLE TRIGGER USER'); await prisma.vyraBill.updateMany({ data: { createdAt: shopDayDate(early) } }); await prisma.$executeRawUnsafe('ALTER TABLE "VyraBill" ENABLE TRIGGER USER')
  await paid(number, { paidOn: early }, early); assert.equal((await planOf(S))!.paidUntil, periodEnd(early, 1)); assert.equal(await trialState(prisma, S), 'paid', 'its month is over on paper, but it never ran')
  assert.match((await ownerBills(prisma))!.bills[0].lines[0].text, /from the day you open it/)
  assert.equal((await priceOf(prisma, BUYER, { kind: 'bigger', service: S, tier: 'premium' })).cents, 20_00)
  await startOnOpening(prisma, S, 'tendai', async (tx) => { await tx.website.update({ where: { id: 's' }, data: { openedAt: new Date(), openedBy: 'tendai' } }); return true })
  assert.equal((await planOf(S))!.paidUntil, addShopDays(periodEnd(early, 1), 50)); const left = await priceOf(prisma, BUYER, { kind: 'bigger', service: S, tier: 'premium' }); assert.ok(left.cents > 0 && left.cents < 20_00); await addsUp()
})
// ZP-1556: the words a bill is made under are written on it, with the owner's yes to them, and stay as they were.
test('a bill names the words it is made under and the owner\u2019s yes to them; a later change of the words does not change the bill', async () => {
  const { WEBSITE_TERMS, STUDIO_TERMS } = await import('../src/lib/plans/agreement'), { agree } = await import('../src/lib/plans/agreements')
  // Style was agreed to when it opened; Tech has no yes yet; an older yes to other words does not count.
  await agree(prisma, S, { version: WEBSITE_TERMS.version, price: 'The Plus plan', points: [] }, { version: WEBSITE_TERMS.version, price: 'The Plus plan' }, 'tendai')
  await prisma.serviceAgreement.create({ data: { service: T, version: 'website-0', price: 'old', agreedBy: 'tendai' } })
  const number = await makeBill(prisma, BUYER, { kind: 'period', months: 1, websites: [{ service: S, tier: 'plus' }, { service: T, tier: 'plus' }] }, 'tendai', 54_00)
  const view = async () => (await ownerBills(prisma))!.bills.find((b) => b.number === number)!
  assert.deepEqual((await view()).terms, [{ about: S, version: WEBSITE_TERMS.version, agreed: { by: 'tendai', on: today } }, { about: T, version: WEBSITE_TERMS.version, agreed: null }])
  assert.deepEqual((await view()).seller, SETUP.seller, 'the seller is shown as before')
  // Words agreed to later, or changed later, do not rewrite a bill that exists; paying it still works and the receipt says the same.
  await prisma.serviceAgreement.create({ data: { service: T, version: WEBSITE_TERMS.version, price: 'later', agreedBy: 'tendai' } }); await prisma.serviceAgreement.create({ data: { service: S, version: 'website-2', price: 'newer words', agreedBy: 'tendai' } })
  const before = await view(); await paid(number); const receipt = await view(); assert.equal(receipt.state, 'paid'); assert.deepEqual(receipt.terms, before.terms); assert.equal(before.terms[1].agreed, null)
  // Credits are under the AI words, with the yes given before the first AI photo.
  await agree(prisma, 'studio', { version: STUDIO_TERMS.version, price: 'p', points: [] }, { version: STUDIO_TERMS.version, price: 'p' }, 'tendai'); await askForCredits(prisma, 500, 'tendai')
  const credits = await make({ kind: 'credits' }); assert.deepEqual((await ownerBills(prisma))!.bills.find((b) => b.number === credits)!.terms, [{ about: 'studio', version: STUDIO_TERMS.version, agreed: { by: 'tendai', on: today } }])
  // A bill from before this was built shows none, and is not broken by it.
  await prisma.$executeRawUnsafe(`UPDATE "VyraBill" SET seller = seller - 'terms' WHERE number = '${credits}'`).catch(() => null)
})
test('credits: only what the owner asked for, only after the money, once', async () => {
  await assert.rejects(make({ kind: 'credits' }), refusal(/Ask for credits first/))
  await askForCredits(prisma, 1000, 'tendai'); const number = await make({ kind: 'credits' }); assert.equal(await make({ kind: 'credits' }), number); assert.equal((await openRequest(prisma))!.bill, number); assert.equal((await readBalance(prisma)).available, 0)
  await assert.rejects(sayPaid(prisma, number, 'ab', 'tendai'), refusal(/number that is in your payment message/)); await sayPaid(prisma, number, 'mp 12.ab', 'tendai'); await sayPaid(prisma, number, 'MP12.AB', 'tendai'); assert.equal((await readBalance(prisma)).available, 0, 'saying it is not paying')
  assert.equal((await ownerBills(prisma))!.bills[0].state, 'said'); assert.equal(await prisma.vyraBillEntry.count(), 1); await assert.rejects(cancelBill(prisma, number, 'tendai'), refusal(/told us/))
  assert.match((await reconcile(prisma, Date.now() + 3 * 86_400_000)).look[0], /owner said on .* Find the money/)
  const m = await money(number); await Promise.all([1, 2].map(() => settle(prisma, 'shop-a', m, 'desk'))); assert.equal((await readBalance(prisma)).available, 1000); assert.equal(await openRequest(prisma), null)
  const r = await addsUp(); assert.deepEqual(r.credits, { available: 1000, held: 0, bought: 1000, byHand: 0, used: 0, back: 0 })
  await askForCredits(prisma, 500, 'tendai'); const second = await make({ kind: 'credits' }); await cancelBill(prisma, second, 'tendai'); assert.equal(await openRequest(prisma), null)
})
test('the money goes back: days, plan and unused credits go back once; used credits are named', async () => {
  const month = await make({ kind: 'period', months: 1, websites: [{ service: S, tier: 'essential' }] }); await paid(month); const until = (await planOf(S))!.paidUntil!
  const bigger = await make({ kind: 'bigger', service: S, tier: 'plus' }); await paid(bigger); const ahead = await make(one(S, 'plus', 3)); await paid(ahead)
  await giveBack(prisma, 'shop-a', ahead, 'Bank took it back', 'desk'); assert.equal((await planOf(S))!.paidUntil, until); assert.equal((await giveBack(prisma, 'shop-a', ahead, 'Again', 'desk')).repeated, true); assert.equal((await planOf(S))!.paidUntil, until)
  await giveBack(prisma, 'shop-a', bigger, 'Wrong plan', 'desk'); assert.equal((await planOf(S))!.tier, 'essential'); await giveBack(prisma, 'shop-a', month, 'Bank took it back', 'desk'); assert.equal((await planOf(S))!.paidUntil, addShopDays(today, -1))
  await askForCredits(prisma, 100, 'tendai'); const credits = await make({ kind: 'credits' }); await paid(credits); await reserve(prisma, { id: 9001, imageMode: 'AI' }, 'tendai')
  assert.deepEqual(await giveBack(prisma, 'shop-a', credits, 'Bank took it back', 'desk'), { repeated: false, owes: 80 }); assert.equal((await readBalance(prisma)).available, 0)
  const r = await addsUp(); assert.ok(r.look.some((l) => /after 80 of its credits were used/.test(l))); assert.equal(r.paid, r.returned); await assert.rejects(giveBack(prisma, 'shop-b', credits, 'x', 'desk'), refusal(/not a bill of/))
  const told = await syncMessages(prisma, HOSTS); assert.equal(told.filter((m) => m.kind === 'back').length, 4); assert.equal(told.filter((m) => m.key.startsWith('bill:paid')).length, 4); assert.ok(!told.some((m) => m.kind === 'credits'))
})
test('the check finds what does not add up', async () => {
  await askForCredits(prisma, 100, 'tendai'); await paid(await make({ kind: 'credits' })); await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 5000 } }); assert.match((await reconcile(prisma)).wrong[0], /balance says 5000 .* journal says 100/)
  await prisma.studioAccount.update({ where: { id: 1 }, data: { available: 150 } }); await post(prisma, 'FUND', 50, 'bill-V-SHOP-A-0077', 'x').catch(() => {}); assert.ok((await reconcile(prisma)).wrong.some((w) => /bill-V-SHOP-A-0077: credits without a paid bill/.test(w)))
})
test('what comes from a phone is checked; without Vyra’s accounts there are no bills', async () => {
  for (const v of [null, {}, { kind: 'period', months: 2, websites: [{ service: S, tier: 'plus' }] }, { kind: 'period', months: 1, websites: [] }, { kind: 'period', months: 1, websites: [{ service: S, tier: 'gold' }] }, { kind: 'period', months: 1, websites: [{ service: S, tier: 'plus' }, { service: S, tier: 'plus' }] }, { kind: 'bigger', service: S }]) assert.throws(() => readWant(v), refusal(/Choose/))
  await assert.rejects(priceOf(prisma, BUYER, one('website:zzz', 'plus')), refusal(/not found/))
  assert.equal(billingSetup({} as NodeJS.ProcessEnv), null); for (const bad of ['x', '{}', JSON.stringify({ ...SETUP, accounts: [] }), JSON.stringify({ ...SETUP, test: undefined }), JSON.stringify({ ...SETUP, accounts: [SETUP.accounts[0], SETUP.accounts[0]] })]) assert.throws(() => billingSetup({ VYRA_BILLING: bad } as unknown as NodeJS.ProcessEnv), /VYRA_BILLING is not right/)
})
test('the whole thing as somebody at Vyra does it', async () => {
  const directory = JSON.stringify([{ id: 'shop-a', name: 'Shop A', office: 'office.a.example', websites: HOSTS, photos: 'p' }])
  const tool = (file: string, ...args: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', `server/${file}.ts`, ...args], { env: { ...process.env, VYRA_DIRECTORY: directory, VYRA_DB_SHOP_A: process.env.DATABASE_URL }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
  assert.match(tool('bills').out, /^Use:/); const made = tool('bills', 'shop-a', 'make', '1', 's=plus', 't=plus', 'desk'); assert.match(made.out, /V-SHOP-A-0001 \| \$54\.00 .* waits for money/)
  assert.match(tool('bills', 'list').out, /1 bill\(s\) wait/); const wrong = tool('bills', 'shop-a', 'paid', 'V-SHOP-A-0001', '45.00', 'USD', 'ecocash', today, 'MP1.X', 'desk'); assert.equal(wrong.code, 1); assert.match(wrong.out, /for 54\.00, not 45\.00/)
  assert.match(tool('bills', 'shop-a', 'paid', 'v-shop-a-0001', '54.00', 'usd', 'ecocash', today, 'MP1.X', 'desk').out, /\| paid \|/); assert.match(tool('bills', 'shop-a', 'paid', 'V-SHOP-A-0001', '54.00', 'USD', 'ecocash', today, 'MP1.X', 'desk').out, /Already written before/)
  const check = tool('bills', 'check'); assert.equal(check.code, 0, check.out); assert.match(check.out, /shop-a: adds up \| 1 bills, \$54\.00 \| paid \$54\.00/); assert.doesNotMatch(check.out, /tendai|Shop A|Style/)
  assert.match(tool('bills', 'shop-a', 'show').out, /refused: 45\.00 USD, MP1X/); assert.match(tool('plans', 'shop-a', 's', 'paid', addShopDays(today, 60), 'X-1', 'USD 1.00', 'desk').out, /use server\/bills\.ts/); assert.match(tool('studio-credits', 'shop-a', 'fund', '100', 'X-1', 'desk').out, /use server\/bills\.ts/)
  assert.match(tool('bills', 'shop-a', 'returned', 'V-SHOP-A-0001', 'Bank took it back', 'desk').out, /the money went back/); assert.equal(tool('bills', 'check').code, 0)
})

// Checkpoint 19, looking for what breaks with two people at once.
test('one payment, two bills, at the same moment: one is paid, the other is refused in plain words and written down', async () => {
  for (let round = 0; round < 4; round++) {
    await clear(); for (const [i, id] of ['s', 't'].entries()) await prisma.website.create({ data: { id, name: id === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
    const first = await make(one(S, 'essential')), second = await make(one(T, 'essential')), reference = `SAME-${round}`
    const ms = [await money(first, { reference }), await money(second, { reference })]
    const ends = await Promise.allSettled(ms.map((m) => settle(prisma, 'shop-a', m, 'desk')))
    const lost = ends.filter((e) => e.status === 'rejected') as PromiseRejectedResult[]
    assert.equal(ends.filter((e) => e.status === 'fulfilled').length, 1); assert.equal(lost.length, 1)
    assert.ok(refusal(/already paid another bill\. Nothing was switched on\. This is written down\./)(lost[0].reason), `round ${round}: ${String(lost[0].reason?.message).slice(0, 200)}`)
    assert.equal(await prisma.vyraBillEntry.count({ where: { kind: 'PAID' } }), 1); assert.equal(await prisma.vyraBillEntry.count({ where: { kind: 'REFUSED', reference: reference.replace('-', '') } }), 1); assert.equal(await prisma.servicePlanChange.count({ where: { kind: 'PAID' } }), 1)
    await addsUp()
  }
})

test('a payment that paid a bill cannot also be written down by hand, one after the other or at the same moment', async () => {
  const number = await make(one(T, 'essential')); await paid(number, { reference: 'mp77.both' })
  await assert.rejects(pay(prisma, S, periodEnd(today, 1), 'MP77.BOTH', 'USD 15.00', 'desk'), /already paid bill V-SHOP-A-0001/)
  await assert.rejects(pay(prisma, S, periodEnd(today, 1), ' mp77.both ', 'USD 15.00', 'desk'), /already paid bill/); assert.equal(await planOf(S), undefined)
  for (let round = 0; round < 4; round++) {
    await clear(); for (const [i, id] of ['s', 't'].entries()) await prisma.website.create({ data: { id, name: id === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
    const bill = await make(one(T, 'essential')), reference = `HAND-${round}`
    const ends = await Promise.allSettled([settle(prisma, 'shop-a', await money(bill, { reference }), 'desk'), pay(prisma, S, periodEnd(today, 1), reference, 'USD 15.00', 'desk')])
    assert.equal(ends.filter((e) => e.status === 'fulfilled').length, 1, `round ${round}: one payment counted ${ends.filter((e) => e.status === 'fulfilled').length} times`)
    assert.equal(await prisma.servicePlanChange.count({ where: { kind: 'PAID' } }), 1)
  }
})

// Checkpoint 25 (ZP-1666): credits that come back after their bill's money went back are not the owner's any more.
test('a bill\u2019s money goes back while its credits are set aside: when they are freed they are taken for the bill, not given to the owner', async () => {
  await askForCredits(prisma, 100, 'tendai'); const credits = await make({ kind: 'credits' }); await paid(credits); await reserve(prisma, { id: 9101, imageMode: 'AI' }, 'tendai')
  assert.deepEqual(await giveBack(prisma, 'shop-a', credits, 'Bank took it back', 'desk'), { repeated: false, owes: 80 })
  assert.equal(await prisma.$transaction((tx) => release(tx, 9101, 'tendai')), 80)
  const b = await readBalance(prisma); assert.deepEqual([b.available, b.held], [0, 0], 'nothing that nobody paid for is left'); assert.deepEqual(await owedNow(prisma), [])
  const r = await addsUp(); assert.ok(r.look.some((l) => /80 came back and were taken since, 0 are still not paid for/.test(l)), r.look.join(' | '))
  assert.deepEqual(r.credits, { available: 0, held: 0, bought: 100, byHand: 0, used: 0, back: 100 })
})
test('a bill\u2019s money goes back after its credits were used: a charge undone later pays the bill\u2019s credits first, also after new credits were bought', async () => {
  await askForCredits(prisma, 100, 'tendai'); const credits = await make({ kind: 'credits' }); await paid(credits); await reserve(prisma, { id: 9102, imageMode: 'AI' }, 'tendai')
  await prisma.$transaction(async (tx) => { for (const u of ['listing', 'photo-0', 'photo-1', 'photo-2'] as const) await charge(tx, 9102, u, 'tendai') })
  assert.deepEqual(await giveBack(prisma, 'shop-a', credits, 'Bank took it back', 'desk'), { repeated: false, owes: 80 }); assert.equal((await readBalance(prisma)).available, 0)
  // A photo that was a mistake and never corrected: its 25 come back (Michael, 1 Jan), and go to the bill.
  assert.equal(await prisma.$transaction((tx) => undoUncorrected(tx, 9102, [0], 'tendai')), 25); assert.equal((await readBalance(prisma)).available, 0); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [55])
  // New credits bought with other money are the owner's own: they do not pay the old bill by themselves.
  await post(prisma, 'FUND', 100, 'fund-MP77', 'desk'); assert.equal((await readBalance(prisma)).available, 100); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [55])
  assert.equal(await prisma.$transaction((tx) => undoUncorrected(tx, 9102, [1], 'tendai')), 25); assert.equal((await readBalance(prisma)).available, 100, 'the 25 that came back were not added'); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [30])
  // The same photo again gives nothing, and takes nothing.
  assert.equal(await prisma.$transaction((tx) => undoUncorrected(tx, 9102, [0, 1], 'tendai')), 0); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [30])
  const r = await addsUp(); assert.ok(r.look.some((l) => /50 came back and were taken since, 30 are still not paid for/.test(l)), r.look.join(' | '))
  // Credits bought AFTER the money went back, set aside, used or freed: what comes back of those is the owner's own
  // (found by the separate check: freed new credits were taken for the old bill).
  await askForCredits(prisma, 100, 'tendai'); const other = await make({ kind: 'credits' }); await paid(other); await reserve(prisma, { id: 9103, imageMode: 'AI' }, 'tendai')
  const before = (await readBalance(prisma)).available
  assert.equal(await prisma.$transaction((tx) => release(tx, 9103, 'tendai')), 80); assert.equal((await readBalance(prisma)).available, before + 80, 'freed new credits stay the owner\u2019s'); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [30])
  await reserve(prisma, { id: 9104, imageMode: 'AI' }, 'tendai'); await prisma.$transaction(async (tx) => { for (const u of ['listing', 'photo-0', 'photo-1', 'photo-2'] as const) await charge(tx, 9104, u, 'tendai') })
  const was = (await readBalance(prisma)).available
  await prisma.$transaction((tx) => undoUncorrected(tx, 9104, [2], 'tendai')); assert.equal((await readBalance(prisma)).available, was + 25, 'a new charge undone is the owner\u2019s'); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [30])
  // The old draft's third photo, charged before the money went back, still pays the old bill.
  await prisma.$transaction((tx) => undoUncorrected(tx, 9102, [2], 'tendai')); assert.equal((await readBalance(prisma)).available, was + 25); assert.deepEqual(await owedNow(prisma).then((o) => o.map((x) => x.owes)), [5])
  assert.deepEqual((await addsUp()).wrong, [])
})
