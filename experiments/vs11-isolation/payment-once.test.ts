// ZP-1556 / ZP-992: one payment number counts once for a whole business: for any of its websites, written down by hand or
// paying a bill, however it is typed ("MP 12", "mp12"). Two throwaway PostgreSQL databases (two businesses), made-up data.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/payment-once.test.ts
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { periodEnd } from '@/lib/plans/bill'
import { makeBill, readBills, settle, type Want } from '@/lib/plans/bills'
import { reconcile } from '@/lib/plans/reconcile'
import { fundByHand } from '@/lib/plans/payment-once'
import { pay, planDay, readPlans } from '@/lib/plans/service'
import { readBalance } from '@/lib/studio/credits'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = { a: 'vs11_pay_a', b: 'vs11_pay_b' }
process.env.VYRA_BILLING = JSON.stringify({ seller: { name: 'Vyra (made up)', address: '1 Example Road, Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Vyra Example' }], test: true })
const url = (d: string) => { const u = new URL(ADMIN); u.pathname = `/${d}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
let a: PrismaClient, b: PrismaClient
const S = 'website:s', T = 'website:t', today = planDay(), month = periodEnd(today, 1), two = periodEnd(today, 2)
const buyer = (id: 'a' | 'b') => ({ id: `shop-${id}`, name: `Shop ${id.toUpperCase()}`, hosts: { s: `s.${id}.example`, t: `t.${id}.example` } })
const one = (service: string): Want => ({ kind: 'period', months: 1, websites: [{ service, tier: 'essential' }] })
const both: Want = { kind: 'period', months: 1, websites: [{ service: S, tier: 'essential' }, { service: T, tier: 'essential' }] }
const money = async (db: PrismaClient, number: string, reference: string) => ({ number, cents: (await readBills(db)).find((x) => x.number === number)!.cents, currency: 'USD', paidTo: 'ecocash', paidOn: today, reference })
const until = async (db: PrismaClient, service: string) => (await readPlans(db)).get(service)?.paidUntil ?? null
/** Every line of the journal as it is, to show that nothing already written is rewritten. */
const journal = async (db: PrismaClient) => JSON.stringify(await db.servicePlanChange.findMany({ orderBy: { id: 'asc' } }))
const paidLines = (db: PrismaClient) => db.servicePlanChange.count({ where: { kind: 'PAID' } })
const done = (ends: PromiseSettledResult<unknown>[]) => ends.filter((e) => e.status === 'fulfilled').length
const words = (ends: PromiseSettledResult<unknown>[]) => ends.flatMap((e) => (e.status === 'rejected' ? [String((e.reason as Error).message)] : []))

before(async () => {
  for (const d of Object.values(DBS)) {
    await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await admin(`CREATE DATABASE ${d}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(d), DIRECT_URL: url(d) }, stdio: 'pipe' })
  }
  a = new PrismaClient({ datasources: { db: { url: url(DBS.a) } } }); b = new PrismaClient({ datasources: { db: { url: url(DBS.b) } } })
})
after(async () => { await a?.$disconnect(); await b?.$disconnect(); for (const d of Object.values(DBS)) await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) })
beforeEach(async () => {
  for (const db of [a, b]) {
    await db.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange", "StudioCreditRequest", "StudioEntry", "ServiceAgreement", "Website" RESTART IDENTITY CASCADE')
    await db.studioAccount.upsert({ where: { id: 1 }, create: { id: 1 }, update: { available: 0, held: 0 } })
    for (const [i, id] of ['s', 't'].entries()) await db.website.create({ data: { id, name: id === 's' ? 'Style' : 'Tech', sortOrder: 90 + i, openedAt: new Date(), openedBy: 'test' } })
  }
})

test('by hand, one after the other: the same payment typed another way is not counted again, for this website or the other one', async () => {
  await pay(a, S, month, 'MP 12', 'USD 15.00', 'desk'); const was = await journal(a)
  // The same website, a later day: this made the website paid for longer with one payment.
  await assert.rejects(pay(a, S, two, 'mp12', 'USD 15.00', 'desk'), /already used/); assert.strictEqual(await until(a, S), month)
  // The other website of the same business.
  for (const typed of ['MP 12', 'mp12', ' Mp  12 ', 'MP12']) await assert.rejects(pay(a, T, month, typed, 'USD 15.00', 'desk'), /already used/, typed)
  assert.strictEqual(await until(a, T), null, 'the other website is as it was'); assert.strictEqual(await paidLines(a), 1); assert.strictEqual(await journal(a), was, 'nothing already written was rewritten')
})

test('by hand: exactly the same again is harmless, however it is typed; other details are refused', async () => {
  await pay(a, S, month, 'MP 12', 'USD 15.00', 'desk'); const was = await journal(a)
  for (const typed of ['MP 12', 'mp12', ' mp 12 ']) await pay(a, S, month, typed, 'USD 15.00', 'desk')
  assert.strictEqual(await journal(a), was); assert.strictEqual(await until(a, S), month)
  await assert.rejects(pay(a, S, month, 'mp12', 'USD 30.00', 'desk'), /already used/); assert.strictEqual(await journal(a), was)
})

test('by hand, at the same moment: one of many ways to type one payment is counted, for one website', async () => {
  for (let round = 0; round < 4; round++) {
    await a.$executeRawUnsafe('TRUNCATE "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const ends = await Promise.allSettled([pay(a, S, month, 'MP 12', 'USD 15.00', 'desk'), pay(a, T, month, 'mp12', 'USD 15.00', 'desk'), pay(a, S, two, 'Mp12', 'USD 15.00', 'desk'), pay(a, T, two, ' MP  12', 'USD 15.00', 'desk')])
    assert.strictEqual(done(ends), 1, `round ${round}: counted ${done(ends)} times`); assert.strictEqual(await paidLines(a), 1); for (const w of words(ends)) assert.match(w, /already used/)
    assert.strictEqual([await until(a, S), await until(a, T)].filter(Boolean).length, 1, 'one website got its days')
  }
})

test('by hand first, then a bill paid with the same payment typed another way: refused and written down; the reverse too', async () => {
  await pay(a, S, month, 'MP 12', 'USD 15.00', 'desk'); const bill = await makeBill(a, buyer('a'), one(T), 'tendai')
  for (const typed of ['mp12', 'MP 12', 'm p 1 2']) await assert.rejects(settle(a, 'shop-a', await money(a, bill, typed), 'desk'), /already written down by hand\. Nothing was switched on\. This is written down\./, typed)
  assert.strictEqual(await until(a, T), null); assert.strictEqual(await a.vyraBillEntry.count({ where: { kind: 'PAID' } }), 0); assert.strictEqual(await a.vyraBillEntry.count({ where: { kind: 'REFUSED' } }), 3)
  // The bill can still be paid with its own payment.
  await settle(a, 'shop-a', await money(a, bill, 'MP 13'), 'desk'); assert.strictEqual(await until(a, T), month)
  // The reverse: that payment paid a bill, so it is not written down by hand for the other website.
  const was = await journal(a)
  for (const typed of ['MP 13', 'mp13', ' mp 13 ']) await assert.rejects(pay(a, S, two, typed, 'USD 15.00', 'desk'), /already paid bill V-SHOP-A-0001/, typed)
  assert.strictEqual(await journal(a), was); assert.strictEqual(await until(a, S), month); assert.deepStrictEqual((await reconcile(a)).wrong, [])
})

test('a bill and a by-hand note for the same payment at the same moment, typed differently: one of them counts', async () => {
  for (let round = 0; round < 4; round++) {
    await a.$executeRawUnsafe('TRUNCATE "VyraBillEntry", "VyraBill", "ServicePlan", "ServicePlanChange" RESTART IDENTITY CASCADE')
    const bill = await makeBill(a, buyer('a'), one(T), 'tendai')
    const ends = await Promise.allSettled([settle(a, 'shop-a', await money(a, bill, 'MP 12'), 'desk'), pay(a, S, month, 'mp12', 'USD 15.00', 'desk'), pay(a, S, two, 'Mp 12', 'USD 15.00', 'desk')])
    assert.strictEqual(done(ends), 1, `round ${round}: counted ${done(ends)} times`); assert.strictEqual(await paidLines(a), 1); assert.strictEqual([await until(a, S), await until(a, T)].filter(Boolean).length, 1)
  }
})

test('one bill for two websites is paid with one payment, both are switched on, and a repeat of it changes nothing', async () => {
  const bill = await makeBill(a, buyer('a'), both, 'tendai'), m = await money(a, bill, 'MP 20')
  assert.strictEqual((await settle(a, 'shop-a', m, 'desk')).repeated, false); assert.deepStrictEqual([await until(a, S), await until(a, T)], [month, month]); const was = await journal(a)
  for (const typed of ['MP 20', 'mp20', ' mp 20']) assert.strictEqual((await settle(a, 'shop-a', { ...m, reference: typed }, 'desk')).repeated, true, typed)
  const again = await Promise.all([1, 2, 3].map(() => settle(a, 'shop-a', { ...m, reference: 'Mp20' }, 'desk'))); assert.ok(again.every((r) => r.repeated))
  assert.strictEqual(await journal(a), was); assert.strictEqual(await paidLines(a), 2); assert.strictEqual(await a.vyraBillEntry.count(), 1); assert.deepStrictEqual((await reconcile(a)).wrong, [])
  // And that payment is spent: not by hand, not for a second bill.
  await assert.rejects(pay(a, S, two, 'mp 20', 'USD 15.00', 'desk'), /already paid bill/)
})

test('references written down before this rule, with spaces and small letters, count as used', async () => {
  // As older versions stored them: exactly as typed. Written by the database's owner, as a restore would.
  await a.servicePlan.create({ data: { service: S, paidUntil: new Date(`${month}T00:00:00Z`) } })
  await a.servicePlanChange.create({ data: { service: S, kind: 'PAID', reference: ' mp\u00a012\t', paidUntil: new Date(`${month}T00:00:00Z`), note: 'USD 15.00', actor: 'old' } })
  await a.studioEntry.create({ data: { eventId: 'FUND-Mp\u00a014', kind: 'FUND', available: 100, held: 0, actor: 'old' } })
  const was = await journal(a)
  await assert.rejects(pay(a, T, month, 'MP12', 'USD 15.00', 'desk'), /already used/); await assert.rejects(pay(a, S, two, 'MP12', 'USD 15.00', 'desk'), /already used/)
  await pay(a, S, month, 'MP12', 'USD 15.00', 'desk') // exactly what the old line says: harmless
  const bill = await makeBill(a, buyer('a'), one(T), 'tendai')
  await assert.rejects(settle(a, 'shop-a', await money(a, bill, 'MP12'), 'desk'), /already written down by hand/); await assert.rejects(settle(a, 'shop-a', await money(a, bill, 'mp14'), 'desk'), /already written down by hand/)
  await assert.rejects(pay(a, T, month, 'MP 14', 'USD 15.00', 'desk'), /already used/, 'a payment that bought credits by hand')
  assert.strictEqual(await journal(a), was); assert.strictEqual(await until(a, T), null)
})

test('another business may have the same payment number: nothing of one is seen by the other', async () => {
  await pay(a, S, month, 'MP 12', 'USD 15.00', 'desk'); const billA = await makeBill(a, buyer('a'), one(T), 'tendai'); await settle(a, 'shop-a', await money(a, billA, 'MP 30'), 'desk')
  await pay(b, S, month, 'mp12', 'USD 15.00', 'desk'); const billB = await makeBill(b, buyer('b'), one(T), 'rudo'); await settle(b, 'shop-b', await money(b, billB, 'mp 30'), 'desk')
  for (const db of [a, b]) { assert.deepStrictEqual([await until(db, S), await until(db, T)], [month, month]); assert.strictEqual(await paidLines(db), 2); assert.deepStrictEqual((await reconcile(db)).wrong, []) }
  await assert.rejects(settle(b, 'shop-b', await money(a, billA, 'MP 31'), 'desk'), /not a bill of shop-b/)
})

test('credits bought by hand follow the same rule: once, harmless when repeated, and never with a payment used for a website or a bill', async () => {
  assert.deepStrictEqual(await fundByHand(a, 100, 'MP 40', 'desk'), { repeated: false })
  for (const typed of ['MP 40', 'mp40', ' Mp 40 ']) assert.deepStrictEqual(await fundByHand(a, 100, typed, 'desk'), { repeated: true }, typed)
  await assert.rejects(fundByHand(a, 300, 'mp40', 'desk'), /already used for something else/); assert.strictEqual((await readBalance(a)).available, 100)
  await assert.rejects(pay(a, S, month, 'mp 40', 'USD 15.00', 'desk'), /already used for credits/); assert.strictEqual(await until(a, S), null)
  await pay(a, S, month, 'MP 41', 'USD 15.00', 'desk'); await assert.rejects(fundByHand(a, 100, 'mp41', 'desk'), /already used for a website/)
  const bill = await makeBill(a, buyer('a'), one(T), 'tendai'); await settle(a, 'shop-a', await money(a, bill, 'MP 42'), 'desk'); await assert.rejects(fundByHand(a, 100, ' mp 42', 'desk'), /already paid bill/)
  const other = await makeBill(a, buyer('a'), { kind: 'period', months: 1, websites: [{ service: S, tier: 'plus' }] }, 'tendai')
  await assert.rejects(settle(a, 'shop-a', await money(a, other, 'mp40'), 'desk'), /already written down by hand/)
  assert.strictEqual((await readBalance(a)).available, 100); assert.strictEqual(await a.studioEntry.count({ where: { kind: 'FUND' } }), 1)
  // At the same moment, for credits and for a website: one of them counts.
  for (let round = 0; round < 4; round++) {
    const ref = `MP 5${round}`, ends = await Promise.allSettled([fundByHand(a, 100, ref, 'desk'), pay(a, T, periodEnd(today, 3 + round), ref.toLowerCase().replace(' ', ''), 'USD 15.00', 'desk'), fundByHand(a, 300, ` ${ref.toLowerCase()}`, 'desk')])
    assert.strictEqual(done(ends), 1, `round ${round}: counted ${done(ends)} times: ${words(ends).join(' | ')}`)
  }
  // The other business may use the same number.
  assert.deepStrictEqual(await fundByHand(b, 100, 'mp40', 'desk'), { repeated: false }); assert.strictEqual((await readBalance(b)).available, 100)
})
