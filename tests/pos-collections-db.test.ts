import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { openPeriod, lockPeriod } from '../src/lib/accounting/journal'
import { setShopCalendarForTests, shopToday } from '../src/lib/shop-day-db'
import { POST as submit } from '../src/app/api/sales/route'
import { currentShopKey } from '../src/lib/shop-key'
import { POST as collect } from "../src/app/api/debtors/[id]/payment/route"
import { loadLedger } from "../src/lib/sale-ledger-db"
import { fundsReport } from "../src/lib/accounting/funds"

test('credit collections in a disposable POS database', async t => {
  const original = { ...process.env }
  process.env.GRACE_POS_ENABLED = process.env.GRACE_POS_SALES_ENABLED = 'true'
  process.env.GRACE_SHOP_KEY = 'pilot-' + randomUUID().slice(0, 8)
  setShopCalendarForTests({ harareFrom: '2020-01-01' })
  t.after(() => {
    setShopCalendarForTests(null)
    for (const name of ['GRACE_POS_ENABLED', 'GRACE_POS_SALES_ENABLED', 'GRACE_SHOP_KEY']) {
      if (original[name] === undefined) delete process.env[name]
      else process.env[name] = original[name]
    }
  })
  const actor = { userId: 72, username: 'owner', role: 'OWNER' as const, shop: currentShopKey() }
  const staff = await createToken(71, 'clerk', 'STAFF')
  const day = await shopToday(db)
  const product = await db.product.create({ data: { itemNumber: randomUUID(), productName: 'Synthetic',
    sellingPriceUsd: 20, unitCostUsd: 8.50, currentQuantity: 5 }, include: { variants: true } })
  const item = { productId: product.id, quantity: 1, unitPrice: 20 }
  const request = (body: object, token = staff) => new Request('http://localhost/api/sales', {
    method: 'POST', headers: { cookie: 'auth-token=' + token }, body: JSON.stringify(body),
  })
  await openPeriod(actor, day)
  const customer = (phoneNumber: string) => db.debtor.create({ data: { customerName: 'Synthetic twins', phoneNumber } })
  const a = await customer('0001')
  const b = await customer('0002')
  const balance = async (id: number) => (await db.debtor.findUniqueOrThrow({ where: { id } })).outstandingBalance
  const sell = async () => {
    const result = await submit(request({ items: [item], paymentType: 'CREDIT', creditAmount: 20, debtorId: b.id, requestKey: randomUUID() }))
    assert.equal(result.status, 201)
    return (await result.json()).id
  }
  const first = await sell()
  const second = await sell()
  const key = randomUUID()
  const pay = (extra: object = {}, id = b.id) => collect(request({
    amount: 10, channel: 'ECOCASH', reference: ' zz 123 ', requestKey: key, ...extra,
  }), { params: Promise.resolve({ id: String(id) }) })
  const cash = () => db.cashPosition.findMany()
  const before = await cash()
  await t.test('same name, explicit account and concurrent retries', async () => {
    assert.equal(await balance(a.id), 0)
    assert.equal(await balance(b.id), 40)
    assert.deepEqual((await Promise.all([pay(), pay()])).map(r => r.status), [201, 201])
    assert.equal(await balance(b.id), 30)
    assert.deepEqual(await cash(), before)
    const tx = await db.debtorTransaction.findUniqueOrThrow({ where: { requestKey: key }, include: { journal: { include: { lines: true } }, account: true } })
    assert.equal(tx.account?.channel, 'ECOCASH')
    assert.equal(tx.journal?.sourceEvent, 'collection:' + key)
    assert.deepEqual(tx.journal?.lines.map(l => l.code).sort(), ['receivables', 'wallet'])
    assert.deepEqual((await fundsReport(actor, day)).rows.map(r => Number(r.closing)), [0, 0, 1000, 0])
    assert.equal(await db.journalLine.count({ where: { code: 'sales' } }), 2)
  })
  await t.test('reject conflicting key, reused reference, wrong channel and overpayment', async () => {
    assert.equal((await pay({}, a.id)).status, 409)
    assert.equal((await pay({ requestKey: randomUUID(), reference: 'ZZ123' })).status, 409)
    assert.equal((await pay({ channel: 'CREDIT' })).status, 400)
    assert.equal((await pay({ amount: 30.01, requestKey: randomUUID(), reference: 'next' })).status, 409)
    assert.equal(await db.journalEntry.count(), 3)
    assert.equal(await balance(b.id), 30)
  })
  await t.test('bank collection applies oldest first and only cash increases the till', async () => {
    assert.equal((await pay({ channel: 'BANK', requestKey: randomUUID(), amount: 15, reference: 'bank1' })).status, 201)
    const { events } = await loadLedger(db, { saleIds: [first, second] })
    assert.deepEqual(events.filter(e => e.kind === 'DEBTOR_PAYMENT').map(e => [e.saleId, e.cents]), [[first, 1000], [first, 1000], [second, 500]])
    assert.deepEqual(await cash(), before)
    const cashRequestKey = randomUUID()
    const dailyLog = () => collect(request({ cashRequestKey, amount: 15, notes: null }), { params: Promise.resolve({ id: String(b.id) }) })
    assert.equal((await dailyLog()).status, 201)
    assert.equal((await dailyLog()).status, 201)
    assert.equal((await cash())[0].debtorPaymentsReceived, 15)
    assert.equal(await balance(b.id), 0)
    await lockPeriod(actor, day)
    assert.equal((await pay()).status, 201)
    assert.equal(await balance(b.id), 0)
  })
})
