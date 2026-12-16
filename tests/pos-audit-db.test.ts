import { recordRefund } from '../src/lib/sale-refunds'
import { closeDayClosing, createOrUpdateDayClosing } from '../src/lib/closing'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createToken } from '../src/lib/auth'
import { GET, POST } from '../src/app/api/pos/audit/route'
import { updateProduct } from '../src/lib/products'
import { adjustStock } from '../src/lib/stock'
import db from '../src/lib/db'
import { currentShopKey } from '../src/lib/shop-key'

function request(token: string, body?: object) {
  return new Request('http://localhost/api/pos/audit', {
    headers: { cookie: 'auth-token=' + token }, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
}

test('POS audit and independent decisions', async t => {
  const flag = process.env.GRACE_POS_ENABLED
  t.after(() => {
    if (flag === undefined) delete process.env.GRACE_POS_ENABLED
    else process.env.GRACE_POS_ENABLED = flag
  })
  const staff = await createToken(51, 'test clerk', 'STAFF')
  const owner = await createToken(52, 'test owner', 'OWNER')
  const session = { userId: 52, username: 'test owner', role: 'OWNER' as const, shop: currentShopKey() }
  process.env.GRACE_POS_ENABLED = 'false'
  assert.equal((await GET(request(owner))).status, 404)
  process.env.GRACE_POS_ENABLED = 'true'
  await t.test('permissions', async () => {
    assert.equal((await GET(request(''))).status, 401)
    assert.equal((await GET(request(staff))).status, 403)
    assert.equal((await GET(request(owner))).status, 200)
  })
  const { id } = await db.product.create({ data: { productName: 'Synthetic', itemNumber: randomUUID(), sellingPriceUsd: 20 } })
  const ask = async () => {
    const res = await POST(request(staff, { action: 'DISCOUNT_REQUESTED', productId: id, cents: 1500,
      reason: 'Promotion', actor: 'forged', evidence: 'secret receipt' }))
    assert.equal(res.status, 201)
    return (await res.json()).id
  }
  const requestId = await ask()
  const decision = { action: 'DISCOUNT_APPROVED', requestId, reason: 'Promotion', cents: 1 }
  await t.test('reject staff, self approval, missing or arbitrary reasons', async () => {
    const promoted = await createToken(51, 'test clerk', 'OWNER')
    for (const token of [staff, promoted]) assert.equal((await POST(request(token, decision))).status, 403)
    for (const reason of ['', undefined, 'secret receipt']) {
      assert.equal((await POST(request(owner, { ...decision, reason }))).status, 400)
    }
  })
  await t.test('only one concurrent approval, trusted actor and original amount', async () => {
    const results = await Promise.all([1, 2].map(() => POST(request(owner, decision))))
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
    const events = (await (await GET(request(owner))).json() as { id: number; requestId: number; actor: string; after: object }[])
    const approved = events.find(e => e.requestId === requestId)
    assert.equal(approved?.actor, 'test owner')
    assert.deepEqual(approved?.after, { cents: 1500 })
    const original = events.find(e => e.id === requestId)
    assert.equal(original?.actor, 'test clerk')
    assert.doesNotMatch(JSON.stringify(original), /secret receipt|forged/)
  })
  await t.test('history cannot be rewritten or removed', async () => {
    await assert.rejects(db.posAuditEvent.update({ where: { id: requestId }, data: { actor: 'changed' } }), /append-only/)
    await assert.rejects(db.posAuditEvent.delete({ where: { id: requestId } }), /append-only/)
  })
  await t.test('failed audit rolls back edit, successful changes are recorded, stale approval denied', async () => {
    const next = await ask()
    await assert.rejects(updateProduct(id, { sellingPriceUsd: 17 }), /Owner approval/)
    await updateProduct(id, { sellingPriceUsd: 19, notes: 'private' }, session)
    await adjustStock(id, 4, 'private', session.username, session)
    const events = await db.posAuditEvent.findMany({ where: { reference: 'Product #' + id }, orderBy: { id: 'desc' } })
    assert.equal(events[0].action, 'STOCK_ADJUSTED')
    assert.equal(events[1].action, 'PRICE_CHANGED')
    assert.equal((events[1].before as { sellingPriceUsd: number }).sellingPriceUsd, 20)
    assert.doesNotMatch(JSON.stringify(events), /private/)
    assert.equal((await POST(request(owner, { ...decision, requestId: next }))).status, 409)
    assert.equal((await POST(request(owner, { action: 'DISCOUNT_DECLINED', requestId: next, reason: 'Incorrect price' }))).status, 201)
  })
  await t.test('refund retries log once and till sign-off uses the authenticated owner', async () => {
    const now = new Date('2021-02-15T10:00:00Z')
    const sale = await db.sale.create({ data: { saleDate: now, totalAmount: 20, cashAmount: 20, paymentType: 'CASH' } })
    const input = { amount: 4, method: 'CASH', reason: 'private refund note', requestKey: randomUUID() }
    for (let i = 0; i < 2; i++) await recordRefund(db, sale.id, input, session.username, now, session)
    const refunds = await db.posAuditEvent.findMany({ where: { reference: 'Sale #' + sale.id } })
    assert.equal(refunds.length, 1)
    assert.doesNotMatch(JSON.stringify(refunds), /private refund note/)
    const date = new Date(Date.UTC(2000, 0, sale.id)).toISOString().slice(0, 10)
    const day = await createOrUpdateDayClosing(date, { createdBy: session.username })
    await closeDayClosing(day.id, 'manual name', 0, session.username, undefined, session)
    const logged = await db.posAuditEvent.findFirstOrThrow({ where: { reference: 'Closing #' + day.id } })
    assert.equal(logged.actor, session.username)
    assert.equal(logged.action, 'TILL_CLOSED')
  })
})
