import { proof } from './merchant-proof-fixture'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { openPeriod } from '../src/lib/accounting/journal'
import { setShopCalendarForTests, shopToday } from '../src/lib/shop-day-db'
import { POST as submit } from '../src/app/api/sales/route'
import { currentShopKey } from '../src/lib/shop-key'
import { fundsReport } from "../src/lib/accounting/funds"
import { GET, POST } from "../src/app/api/pos/splits/route"
import { POST as basket } from "../src/app/api/pos/baskets/route"
import { moneyOfSale, recordRefund } from "../src/lib/sale-refunds"

test('split payments in a disposable POS database', async t => {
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
    sellingPriceUsd: 100, unitCostUsd: 8.50, currentQuantity: 5 }, include: { variants: true } })
  await openPeriod(actor, day)
  const customer = await db.debtor.create({ data: { customerName: 'Test' } })
  const id = randomUUID()
  const request = (body?: object, token = staff) => new Request('http://localhost/api/pos/splits?id=' + id, {
    method: body ? 'POST' : 'GET', headers: { cookie: 'auth-token=' + token }, body: JSON.stringify(body),
  })
  const lines = [{ id: product.variants[0].id, units: 1, sellingPriceUsd: 100 }]
  const parts = [
    { channel: 'CASH', amountCents: 4000 },
    { channel: 'ECOCASH', amountCents: 3000, reference: ' wallet 1 ' },
    { channel: 'CARD_CLEARING', amountCents: 2000, reference: 'terminal-1' },
    { channel: 'CREDIT', amountCents: 1000 },
  ]
  const stage = (extra: object = {}) => basket(request({ action: 'stage', id, revision: 0, debtorId: customer.id, lines, parts, ...extra }))
  const complete = () => POST(request({ action: 'complete', id }))
  const stock = async () => (await db.product.findUniqueOrThrow({ where: { id: product.id } })).currentQuantity
  await t.test('reject excess, missing customer, unsupported channel and missing reference', async () => {
    assert.equal((await stage({ parts: [{ channel: 'BANK', amountCents: 10001, reference: 'test' }] })).status, 400)
    assert.equal((await stage({ debtorId: undefined })).status, 400)
    assert.equal((await stage({ parts: [{ channel: 'other', amountCents: 10000 }] })).status, 400)
    assert.equal((await stage({ parts: [{ channel: 'BANK', amountCents: 10000 }] })).status, 400)
    assert.equal(await db.posSplit.count(), 0)
  })
  await t.test('recover after interrupted submission and block bypass', async () => {
    assert.equal((await stage()).status, 200)
    assert.equal((await stage({ id: randomUUID() })).status, 409)
    assert.equal((await GET(request(undefined, await createToken(73, 'another', 'STAFF')))).status, 404)
    const pending = await (await GET(request())).json()
    assert.equal(pending.parts.length, 4)
    assert.equal((await POST(request({ action: 'verify', id, channel: 'ECOCASH', amountCents: 2999, reference: 'WALLET1' }))).status, 409)
    assert.equal((await submit(request({ requestKey: id, paymentType: 'CASH', cashAmount: 100,
      items: [{ productId: product.id, quantity: 1, unitPrice: 100 }] }))).status, 409)
    for (const part of pending.parts) {
      assert.equal((await complete()).status, 409)
      assert.equal(await stock(), 5)
      assert.equal(await db.sale.count(), 0)
      assert.equal(await db.journalEntry.count(), 0)
      const response = await POST(request({ action: 'verify', id, channel: part.channel, amountCents: part.amountCents, reference: part.providerReference }))
      if (part.channel === 'CARD_CLEARING') {
        assert.equal(response.status, 409)
        const card = (result?: string, invalid?: boolean, token = staff) =>
          proof(token, id, part.channel, part.amountCents, part.providerReference, result, invalid)
        assert.equal((await card('DECLINED')).status, 409)
        assert.equal((await card(undefined, true)).status, 415)
        assert.equal((await card(undefined, false, await createToken(73, 'other', 'STAFF'))).status, 404)
        assert.equal((await complete()).status, 409)
        assert.equal(await db.paymentEvidence.count(), 0)
        const uploads = await Promise.all([card(), card()])
        assert.deepEqual(uploads.map(r => r.status), [200, 200])
        assert.equal(await db.paymentEvidence.count(), 1)
        assert.equal(await db.sale.count(), 0)
      } else assert.equal(response.status, 200)
    }
  })
  await t.test('concurrent completion and lost response produce one fully allocated receipt', async () => {
    const results = await Promise.all([complete(), complete()])
    const { saleId } = await results[0].json()
    assert.ok(saleId)
    assert.equal((await results[1].json()).saleId, saleId)
    assert.equal((await (await GET(request())).json()).saleId, saleId)
    assert.equal(await stock(), 4)
    assert.equal(await db.sale.count(), 1)
    assert.equal(await db.salePayment.count({ where: { saleId, state: 'CONFIRMED' } }), 4)
    const copy = await db.paymentEvidence.findFirstOrThrow({ where: { splitId: id }, include: { payment: true } })
    assert.equal(copy.payment?.saleId, saleId)
    assert.equal(copy.payment?.providerReference, 'TERMINAL-1')
    assert.equal(copy.confirmation, 'TERMINAL_APPROVED')
    assert.equal(copy.merchantTime?.toISOString(), '2025-01-01T08:00:00.000Z')
    assert.equal(await db.journalEntry.count(), 1)
    assert.equal((await db.cashPosition.findFirstOrThrow()).cashSales, 40)
    assert.deepEqual((await fundsReport(actor, day)).rows.map(r => Number(r.closing)), [4000, 0, 3000, 2000])
    assert.equal((await db.debtor.findUniqueOrThrow({ where: { id: customer.id } })).outstandingBalance, 10)
    const money = await moneyOfSale(db, saleId)
    assert.equal(money.collectedCents, 9000)
    assert.equal(money.outstandingCents, 1000)
    await assert.rejects(recordRefund(db, saleId, { amount: 41, method: "CASH", reason: "Synthetic refund" }, "owner"), /original till payment/)
  })
  await t.test('held basket routes verified bank transfer without increasing cash', async () => {
    const heldId = randomUUID()
    const hold = await basket(request({ action: 'hold', id: heldId, revision: 0, lines }))
    const { revision } = await hold.json()
    const bank = { channel: 'BANK', amountCents: 10000, reference: 'BANK42' }
    assert.equal((await stage({ id: heldId, revision, parts: [bank], debtorId: undefined })).status, 200)
    assert.equal(await db.posBasket.count({ where: { id: heldId } }), 0)
    assert.equal((await POST(request({ action: 'verify', id: heldId, ...bank }))).status, 409)
    assert.equal((await proof(staff, heldId, 'BANK', 10000, 'BANK42', 'CUSTOMER_ONLY')).status, 409)
    assert.equal((await POST(request({ action: 'complete', id: heldId }))).status, 409)
    assert.equal((await proof(staff, heldId, 'BANK', 9900, 'BANK42')).status, 409)
    assert.equal((await proof(staff, heldId, 'BANK', 10000, 'BANK42')).status, 200)
    assert.equal((await POST(request({ action: 'complete', id: heldId }))).status, 200)
    assert.deepEqual((await fundsReport(actor, day)).rows.map(r => Number(r.closing)), [4000, 10000, 3000, 2000])
    assert.equal((await db.cashPosition.findFirstOrThrow()).cashSales, 40)
  })
})
