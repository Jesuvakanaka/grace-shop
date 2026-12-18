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
import { POST as basket } from "../src/app/api/pos/baskets/route"
import { POST as split } from "../src/app/api/pos/splits/route"

test('cash tender in a disposable POS database', async t => {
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
    sellingPriceUsd: 25, unitCostUsd: 8.50, currentQuantity: 5 }, include: { variants: true } })
  const item = { productId: product.id, quantity: 1, unitPrice: 25 }
  const request = (body: object, token = staff) => new Request('http://localhost/api/sales', {
    method: 'POST', headers: { cookie: 'auth-token=' + token }, body: JSON.stringify(body),
  })
  const post = (extra: object = {}) => submit(request({
    items: [item], paymentType: 'CASH', cashAmount: 25, requestKey: randomUUID(), ...extra,
  }))
  const stock = async () => (await db.product.findUniqueOrThrow({ where: { id: product.id } })).currentQuantity
  await openPeriod(actor, day)
  await t.test('reject insufficient and invalid tender before posting', async () => {
    for (const tenderCents of [2499, 2500.1, -1, null, '3000', 2147483648]) {
      assert.equal((await post({ tenderCents })).status, 400)
    }
    assert.equal(await db.sale.count(), 0)
    assert.equal(await stock(), 5)
  })
  await t.test('store 30, post 25, retain one receipt on retry', async () => {
    const requestKey = randomUUID()
    const results = await Promise.all([post({ requestKey, tenderCents: 3000 }), post({ requestKey, tenderCents: 3000 })])
    assert.deepEqual(results.map(r => r.status), [201, 201])
    assert.equal((await post({ requestKey, tenderCents: 3100 })).status, 409)
    assert.equal(await stock(), 4)
    assert.equal(await db.posReceipt.count(), 1)
    const row = await db.posReceipt.findFirstOrThrow()
    assert.equal(row.tenderCents, 3000)
    assert.equal((await db.salePayment.findFirstOrThrow()).amountCents, 2500)
    assert.equal((await db.cashPosition.findFirstOrThrow()).cashSales, 25)
    assert.equal((await db.posSaleSnapshot.findFirstOrThrow()).productName, 'Synthetic')
  })
  await t.test('split change uses only the cash portion', async () => {
    const id = randomUUID()
    const parts = [{ channel: 'CASH', amountCents: 1000 }, { channel: 'BANK', amountCents: 1500, reference: 'DEMO' }]
    const stage = (tenderCents: number) => basket(request({ action: 'stage', id, revision: 0, tenderCents, parts,
      lines: [{ id: product.variants[0].id, units: 1, sellingPriceUsd: 25 }] }))
    assert.equal((await stage(999)).status, 400)
    assert.equal((await stage(2000)).status, 200)
    for (const part of parts) {
      if (part.channel === 'BANK') {
        assert.equal((await proof(staff, id, 'BANK', 1500, 'DEMO')).status, 200)
        continue
      }
      assert.equal((await split(request({ action: 'verify', id, ...part, reference: part.reference ?? null }))).status, 200)
    }
    const { saleId } = await (await split(request({ action: 'complete', id }))).json()
    const row = await db.posReceipt.findUniqueOrThrow({ where: { saleId }, include: { sale: true } })
    assert.equal(row.tenderCents, 2000)
    assert.equal(row.sale.cashAmount, 10)
    assert.equal((await db.cashPosition.findFirstOrThrow()).cashSales, 35)
  })
})
