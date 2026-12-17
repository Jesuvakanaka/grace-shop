import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { createSale } from '../src/lib/sales'
import { openPeriod, lockPeriod } from '../src/lib/accounting/journal'
import { setShopCalendarForTests, shopToday } from '../src/lib/shop-day-db'
import { shopDayDate } from '../src/lib/shop-day'
import { POST as submit } from '../src/app/api/sales/route'
import { POST as audit } from '../src/app/api/pos/audit/route'
import { createOrUpdateDayClosing, closeDayClosing } from '../src/lib/closing'
import { currentShopKey } from '../src/lib/shop-key'

test('unified sale in a disposable POS database', async t => {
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
  const owner = await createToken(72, 'owner', 'OWNER')
  const staff = await createToken(71, 'clerk', 'STAFF')
  const day = await shopToday(db)
  const product = await db.product.create({ data: { itemNumber: randomUUID(), productName: 'Synthetic',
    sellingPriceUsd: 20, unitCostUsd: 8.50, currentQuantity: 5 }, include: { variants: true } })
  const variantId = product.variants[0].id
  const item = { productId: product.id, quantity: 1, unitPrice: 20 }
  const request = (body: object, token = staff) => new Request('http://localhost/api/sales', {
    method: 'POST', headers: { cookie: 'auth-token=' + token }, body: JSON.stringify(body),
  })
  const post = (extra: object = {}) => submit(request({
    items: [item], paymentType: 'CASH', cashAmount: 20, requestKey: randomUUID(), ...extra,
  }))
  const stock = async () => (await db.product.findUniqueOrThrow({ where: { id: product.id } })).currentQuantity
  await t.test('missing period rolls back cash, stock, receipt, allocations and lines', async () => {
    const before = await Promise.all([db.sale.count(), db.salePayment.count(), db.cashPosition.count(), db.stockMovement.count()])
    assert.equal((await post()).status, 409)
    assert.deepEqual(await Promise.all([db.sale.count(), db.salePayment.count(), db.cashPosition.count(), db.stockMovement.count()]), before)
    assert.equal(await stock(), 5)
  })
  await openPeriod(actor, day)
  await t.test('Daily Log retries return one receipt and balanced posting without exposing cost', async () => {
    const requestKey = randomUUID()
    const responses = await Promise.all([post({ requestKey }), post({ requestKey })])
    assert.deepEqual(responses.map(r => r.status), [201, 201])
    const [a, b] = await Promise.all(responses.map(r => r.json()))
    assert.equal(a.id, b.id)
    assert.doesNotMatch(JSON.stringify(a), /cost|fingerprint/i)
    const saved = await db.posReceipt.findUniqueOrThrow({ where: { saleId: a.id },
      include: { journal: { include: { lines: true } }, sale: { include: { payments: true, items: { include: { snapshot: true } } } } } })
    assert.equal(saved.operatorId, 71)
    assert.deepEqual(saved.businessDay, shopDayDate(day))
    assert.equal(saved.sale.items[0].snapshot?.unitCostCents, 850)
    assert.equal(saved.sale.payments[0].amountCents, 2000)
    assert.equal(saved.journal.lines.length, 4)
    assert.equal(await stock(), 4)
    assert.equal((await post({ requestKey, notes: 'changed' })).status, 409)
  })
  await t.test('both entry points reject tampering and require a key', async () => {
    for (const line of [item, { ...item, variantId }]) {
      assert.equal((await post({ items: [{ ...line, unitPrice: 1 }], cashAmount: 1 })).status, 409)
    }
    assert.equal((await post({ requestKey: null })).status, 400)
    assert.equal(await stock(), 4)
  })
  await t.test('only an unused matching owner decision permits a discount', async () => {
    const ask = await audit(request({ action: 'DISCOUNT_REQUESTED', productId: product.id, variantId, reason: 'Promotion', cents: 1800 }))
    const requestId = (await ask.json()).id
    const discounted = () => post({ register: true, cashAmount: 18,
      items: [{ ...item, variantId, unitPrice: 18, discountRequestId: requestId }] })
    assert.equal((await discounted()).status, 409)
    assert.equal((await audit(request({ action: 'DISCOUNT_APPROVED', reason: 'Promotion', requestId }, owner))).status, 201)
    assert.equal((await discounted()).status, 201)
    assert.equal((await discounted()).status, 409)
    assert.equal(await stock(), 3)
  })
  await t.test('mixed sale separates till from receivables', async () => {
    const res = await post({ paymentType: 'MIXED', cashAmount: 12, creditAmount: 8, newDebtor: true, customerName: 'Synthetic debtor' })
    assert.equal(res.status, 201)
    const saleId = (await res.json()).id
    const rows = await db.salePayment.findMany({ where: { saleId }, include: { account: true }, orderBy: { id: 'asc' } })
    assert.deepEqual(rows.map(r => [r.account.channel, r.amountCents]), [['CASH', 1200], ['CREDIT', 800]])
  })
  await t.test('Harare midnight and closed day', async () => {
    const date = new Date('2022-05-31T22:15:00Z')
    await openPeriod(actor, '2022-06-01')
    const save = () => createSale({ saleDate: date, items: [item], paymentType: 'CASH', cashAmount: 20 }, { actor, requestKey: randomUUID() })
    const sale = await save()
    const receipt = await db.posReceipt.findUniqueOrThrow({ where: { saleId: sale.id } })
    assert.deepEqual(receipt.businessDay, shopDayDate('2022-06-01'))
    const closing = await createOrUpdateDayClosing('2022-06-01', {})
    await closeDayClosing(closing.id, 'owner', 20, 'owner', undefined, actor)
    await assert.rejects(save(), /closed/)
  })
  await t.test('locked month rejects sale then competing cashiers get one last unit', async () => {
    await lockPeriod(actor, '2022-06-01')
    await assert.rejects(createSale({ saleDate: new Date('2022-06-02'), items: [item], paymentType: 'CASH', cashAmount: 20 },
      { actor, requestKey: randomUUID() }), /locked/)
    assert.equal(await stock(), 1)
    const results = await Promise.all([post(), post({ register: true, items: [{ ...item, variantId }] })])
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
    assert.equal(await stock(), 0)
    assert.equal(await db.posReceipt.count(), 5)
  })
})
