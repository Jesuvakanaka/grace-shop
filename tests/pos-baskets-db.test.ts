import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { openPeriod } from '../src/lib/accounting/journal'
import { shopToday, setShopCalendarForTests } from '../src/lib/shop-day-db'
import { GET, POST } from '../src/app/api/pos/baskets/route'
import { POST as pay } from '../src/app/api/sales/route'
import { findLabel } from '../src/lib/pos/labels'
import { addLabel, saleLines, total, type Draft } from '../src/lib/pos/basket'

test('walk-in register with temporary stock', async t => {
  const env = { ...process.env }
  const shop = 'shop-' + randomUUID().slice(0, 10)
  process.env.GRACE_SHOP_KEY = shop
  process.env.GRACE_POS_ENABLED = process.env.GRACE_POS_SALES_ENABLED = 'true'
  setShopCalendarForTests({ harareFrom: '2020-01-01' })
  t.after(() => {
    setShopCalendarForTests(null)
    for (const key of ['GRACE_SHOP_KEY', 'GRACE_POS_ENABLED', 'GRACE_POS_SALES_ENABLED']) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
  })
  const token = await createToken(41, 'clerk', 'STAFF')
  const other = await createToken(42, 'other', 'STAFF')
  const request = (body?: object, actor = token) => new Request('http://localhost/api/pos/baskets', {
    method: body ? 'POST' : 'GET', headers: { cookie: 'auth-token=' + actor }, body: JSON.stringify(body),
  })
  const product = async (sellingPriceUsd: number) => {
    const p = await db.product.create({ data: {
      itemNumber: randomUUID(), productName: 'Synthetic', sellingPriceUsd, unitCostUsd: 5, currentQuantity: 3,
    }, include: { variants: true } })
    const row = await findLabel({ id: p.variants[0].id })
    assert.ok(row)
    return row
  }
  const a = await product(11.25)
  const b = await product(7)
  const lines = addLabel(addLabel(addLabel([], a), a), b)
  const draft = { id: randomUUID(), revision: 0, lines }
  const send = (action: string, basket: Draft, actor = token) => POST(request({ action, ...basket }, actor))
  await t.test('two scans merge, total uses cents and unknown codes add nothing', async () => {
    assert.equal(lines.length, 2)
    assert.equal(lines[0].units, 2)
    assert.equal(total(lines), 2950)
    assert.equal(await findLabel({ code: 'V:' + randomUUID() }), null)
    assert.throws(() => addLabel(addLabel(lines, a), a), /available/)
  })
  const held = await (await send('hold', draft)).json() as Draft
  await t.test('held basket stays private and posts nothing', async () => {
    assert.equal(held.revision, 1)
    assert.equal(await db.posReceipt.count(), 0)
    assert.equal(await db.stockMovement.count({ where: { productId: a.productId } }), 0)
    assert.equal((await findLabel({ id: a.id }))?.quantity, 3)
    assert.equal((await GET(request(undefined, ''))).status, 401)
    assert.deepEqual(await (await GET(request(undefined, other))).json(), [])
    assert.equal((await send('discard', held, other)).status, 409)
    process.env.GRACE_SHOP_KEY = 'elsewhere'
    assert.equal((await GET(request())).status, 403)
    process.env.GRACE_SHOP_KEY = shop
    assert.deepEqual(await (await GET(request())).json(), [held])
  })
  await t.test('review catches stock and price changes and stale revisions', async () => {
    await db.product.update({ where: { id: a.productId }, data: { currentQuantity: 1, sellingPriceUsd: 12 } })
    const short = await send('review', held)
    assert.equal(short.status, 409)
    assert.match((await short.json()).error, /Only 1/)
    held.lines[0].units = 1
    const changed = await send('review', held)
    assert.equal(changed.status, 409)
    const fresh = (await changed.json()).lines
    assert.equal(total(fresh), 1900)
    const updated = await (await send('hold', { ...held, lines: fresh })).json()
    assert.equal(updated.revision, 2)
    assert.equal((await send('review', held)).status, 409)
    Object.assign(held, updated)
  })
  const checkout = () => pay(request({ requestKey: held.id, basketRevision: held.revision, register: true,
    items: saleLines(held.lines), cashAmount: 19, paymentType: 'CASH' }))
  await t.test('failed posting keeps basket, successful retry consumes it once', async () => {
    const blocked = await send('review', held)
    assert.equal(blocked.status, 409)
    assert.match((await blocked.json()).error, /accounting month/)
    assert.equal((await checkout()).status, 409)
    assert.equal(await db.posBasket.count(), 1)
    await openPeriod({ userId: 99, username: 'owner', shop, role: 'OWNER' }, await shopToday(db))
    assert.equal((await send('review', held)).status, 200)
    const [first, repeat] = await Promise.all([checkout(), checkout()])
    assert.equal(first.status, 201)
    assert.equal(repeat.status, 201)
    const sale = await first.json()
    assert.equal(sale.id, (await repeat.json()).id)
    assert.equal(sale.customerName, null)
    assert.equal(sale.items.length, 2)
    assert.equal(await db.posReceipt.count(), 1)
    assert.equal(await db.posBasket.count(), 0)
    assert.equal((await findLabel({ id: a.id }))?.quantity, 0)
    assert.equal((await findLabel({ id: b.id }))?.quantity, 2)
    assert.equal((await send('hold', draft)).status, 409)
  })
})
