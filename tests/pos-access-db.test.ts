import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createToken } from '../src/lib/auth'
import { authorizePos } from '../src/lib/pos/access'
import db from '../src/lib/db'
import { GET as lookup } from '../src/app/api/pos/products/route'
import { GET as products } from '../src/app/api/products/route'
import { GET as product } from '../src/app/api/products/[id]/route'
import { GET as sales } from '../src/app/api/sales/route'
import { GET as receipt } from '../src/app/api/sales/[id]/route'
import { GET as report } from '../src/app/api/insights/route'
import { GET as dashboard } from '../src/app/api/dashboard/route'
import { GET as settings } from '../src/app/api/exchange-rate/route'

function request(token: string, query = '') {
  return new Request('http://localhost/api/pos/products' + query, { headers: { cookie: 'auth-token=' + token } })
}

test('register policy and existing owner-only reports are enforced on the server', async t => {
  const original = process.env.GRACE_POS_ENABLED
  t.after(() => {
    if (original === undefined) delete process.env.GRACE_POS_ENABLED
    else process.env.GRACE_POS_ENABLED = original
  })
  const staff = await createToken(51, 'attendant', 'STAFF')
  const owner = await createToken(52, 'owner', 'OWNER')
  for (const flag of ['', 'false', '1', 'TRUE']) {
    process.env.GRACE_POS_ENABLED = flag
    assert.equal((await lookup(request(owner))).status, 404)
  }
  process.env.GRACE_POS_ENABLED = 'true'
  for (const action of ['lookup', 'register', 'report', 'export', 'settings', 'approve'] as const) {
    for (const [token, expected] of [['', 401], ['invalid', 401], [owner, 200],
      [staff, ['lookup', 'register'].includes(action) ? 200 : 403]] as const) {
      const result = await authorizePos(request(token), action)
      assert.equal(result.ok ? 200 : result.response.status, expected)
    }
  }
  for (const handler of [dashboard, settings, report]) {
    assert.equal((await handler(request(staff, '?csv=overview'))).status, 403)
    assert.equal((await handler(request(''))).status, 401)
  }
  const code = randomUUID()
  const row = await db.product.create({ data: { itemNumber: code, productName: 'Test dress',
    sellingPriceUsd: 25, unitCostUsd: 10, unitCostRmb: 70, currentQuantity: 5, notes: 'Private supplier' } })
  t.after(async () => {
    await db.saleItem.deleteMany({ where: { productId: row.id } })
    await db.sale.deleteMany({ where: { externalRef: code } })
    await db.product.delete({ where: { id: row.id } })
  })
  const sale = await db.sale.create({ data: { saleDate: new Date(), externalRef: code, paymentType: 'CASH',
    cashAmount: 25, totalAmount: 25, items: { create: { productId: row.id, quantity: 1, unitPrice: 25, totalAmount: 25 } } } })
  const args = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
  const staffRequest = request(staff, '?item=' + code)
  const pos = await lookup(staffRequest)
  assert.equal(pos.status, 200)
  assert.match(pos.headers.get('cache-control') ?? '', /no-store/)
  assert.equal((await lookup(request(owner, '?item=' + code))).status, 200)
  assert.equal((await lookup(request(''))).status, 401)
  assert.equal((await product(request(owner), args(row.id))).status, 200)
  assert.equal((await (await product(request(owner), args(row.id))).json()).unitCostUsd, 10)
  process.env.GRACE_POS_ENABLED = 'false'
  assert.equal((await lookup(staffRequest)).status, 404)
  const list = await (await products(staffRequest)).json()
  const history = await (await sales(staffRequest)).json()
  const detail = await (await receipt(staffRequest, args(sale.id))).json()
  for (const item of [await pos.json(), list.find((p: { id: number }) => p.id === row.id),
    await (await product(staffRequest, args(row.id))).json(),
    history.find((s: { id: number }) => s.id === sale.id).items[0].product, detail.items[0].product]) {
    assert.equal(item.sellingPriceUsd, 25)
    assert.equal(item.currentQuantity, 5)
    for (const field of ['unitCostUsd', 'unitCostRmb', 'notes', 'sourceFilename', 'createdBy']) {
      assert.equal(field in item, false, field)
    }
  }
})
