import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { allocateVariants } from '../src/lib/products/variants'
import { POST as sell } from '../src/app/api/sales/route'
import { POST as adjust } from '../src/app/api/stock-movements/adjust/route'
import { GET as lookup } from '../src/app/api/pos/products/route'
import { POST as refund } from '../src/app/api/sales/[id]/refunds/route'
import { POST as voidRefund } from '../src/app/api/sale-refunds/[id]/void/route'
import { processImport, confirmImport } from '../src/lib/import/importer'
import { PRODUCT_SELECT } from '../src/lib/storefront/queries'
import { toPublicProduct } from '../src/lib/storefront/dto'

test('variant stock on a synthetic product', async t => {
  const flag = process.env.GRACE_POS_ENABLED
  process.env.GRACE_POS_ENABLED = 'true'
  t.after(() => {
    if (flag === undefined) delete process.env.GRACE_POS_ENABLED
    else process.env.GRACE_POS_ENABLED = flag
  })
  const owner = await createToken(62, 'manager', 'OWNER')
  const staff = await createToken(63, 'clerk', 'STAFF')
  const itemNumber = randomUUID().toUpperCase()
  const { id: productId } = await db.product.create({ data: {
    productName: 'Synthetic red dress', itemNumber, currentQuantity: 3, sellingPriceUsd: 20,
  } })
  const variants = await allocateVariants(productId, ['M', 'L'].map((size, i) => ({
    sku: itemNumber + size, labelCode: 'V:' + itemNumber + size, size, colour: 'Red', quantity: i + 1,
  })))
  const [large, medium] = variants
  const request = (token: string, body?: object) => new Request('http://localhost/api/pos/products?item=' + itemNumber, {
    headers: { cookie: 'auth-token=' + token }, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
  const count = (quantity: number, reason: string, expectedQuantity: number, token = owner) =>
    adjust(request(token, { productId, variantId: large.id, newQuantity: quantity, countReason: reason, expectedQuantity }))
  const check = async (m: number, l: number) => {
    const row = await (await lookup(request(staff))).json()
    assert.deepEqual(row.variants.map((v: { quantity: number }) => v.quantity), [l, m])
    assert.equal(row.currentQuantity, m + l)
    const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: PRODUCT_SELECT })
    const catalogue = toPublicProduct(product, { now: new Date() })
    assert.equal(catalogue.availability, m + l ? 'FEW_LEFT' : 'SOLD_OUT')
    assert.deepEqual(catalogue.availableOptions, [
      ...(m ? [{ size: 'M', colour: 'Red' }] : []), ...(l ? [{ size: 'L', colour: 'Red' }] : []),
    ])
    assert.doesNotMatch(JSON.stringify(catalogue), /quantity|sku|variantId/i)
  }
  const sale = (variantId?: number) => sell(request(staff, { paymentType: 'CASH', cashAmount: 20,
    items: [{ productId, variantId, quantity: 1, unitPrice: 20 }] }))
  await t.test('ambiguous size and invalid selection cannot take stock', async () => {
    assert.equal((await sale()).status, 409)
    assert.equal((await sale(-1)).status, 409)
    await check(1, 2)
  })
  const results = await Promise.all([sale(medium.id), sale(medium.id)])
  await t.test('two competing sales take only the last medium', async () => {
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
    assert.equal(await db.saleItem.count({ where: { productId } }), 1)
    const movement = await db.stockMovement.findFirstOrThrow({ where: { productId } })
    assert.deepEqual([movement.variantId, movement.variantOpening, movement.variantClosing, movement.createdBy],
      [medium.id, 1, 0, 'clerk'])
    await check(0, 2)
  })
  await t.test('stocktake, stale count, damage and sold-out catalogue', async () => {
    assert.equal((await count(1, 'STOCKTAKE', 2, staff)).status, 403)
    assert.equal((await count(1, 'STOCKTAKE', 2)).status, 200)
    assert.equal((await count(2, 'DAMAGE', 1)).status, 400)
    assert.equal((await count(0, 'DAMAGE', 2)).status, 409)
    const damage = await (await count(0, 'DAMAGE', 1)).json()
    assert.deepEqual([damage.countReason, damage.createdBy, damage.variantOpening, damage.variantClosing],
      ['DAMAGE', 'manager', 1, 0])
    await check(0, 0)
  })
  await t.test('return restores the original size and refund void removes only that size', async () => {
    const item = await db.saleItem.findFirstOrThrow({ where: { productId } })
    const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) })
    const res = await refund(request(owner, { saleItemId: item.id, amount: 20, method: 'CASH', quantity: 1,
      reason: 'Synthetic return' }), params(item.saleId))
    assert.equal(res.status, 201)
    await check(1, 0)
    const id = (await res.json()).refund.id
    assert.equal((await voidRefund(request(owner, { reason: 'Correction' }), params(id))).status, 200)
    await check(0, 0)
  })
  await t.test('opening workbook targets exact SKU and cannot replay', async () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([
      { 'Item Number': itemNumber, SKU: medium.sku, 'Opening Stock': 2 },
      { 'Item Number': itemNumber, SKU: '', 'Opening Stock': 5 },
    ]), 'Stock')
    const draft = await processImport(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), 'stock.xlsx', 'manager')
    const result = await confirmImport(draft.importDocumentId, undefined, 'manager')
    assert.equal(result.importedRows, 1)
    assert.equal(result.skippedRows, 1)
    await assert.rejects(confirmImport(draft.importDocumentId), /DRAFT/)
    await check(2, 0)
  })
  await t.test('unsplit opening stock links automatically and a sale uses the default variant', async () => {
    const product = await db.product.create({ data: {
      productName: 'Synthetic unsplit', itemNumber: randomUUID(), currentQuantity: 5,
    }, include: { variants: true } })
    const opening = await db.stockMovement.create({ data: {
      productId: product.id, movementType: 'OPENING_BALANCE', movementDate: new Date(),
      quantity: 5, openingBalance: 0, closingBalance: 5, createdBy: 'manager',
    } })
    assert.equal(opening.variantId, product.variants[0].id)
    assert.equal(opening.variantClosing, 5)
    const response = await sell(request(staff, { paymentType: 'CASH', cashAmount: 20,
      items: [{ productId: product.id, quantity: 1, unitPrice: 20 }] }))
    assert.equal(response.status, 201)
    const updated = await db.product.findUniqueOrThrow({ where: { id: product.id }, include: { variants: true } })
    assert.deepEqual([updated.currentQuantity, updated.variants[0].quantity], [4, 4])
  })
})
