import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import db from '../src/lib/db'
import { allocateVariants } from '../src/lib/products/variants'

async function fixture() {
  const key = randomUUID().toUpperCase()
  const product = await db.product.create({ data: {
    itemNumber: key, productName: 'Synthetic dress', currentQuantity: 22, sellingPriceUsd: 25,
    sizes: 'S M L', colours: 'Black, red',
  } })
  const rows = ['S', 'M', 'L', 'M'].map((size, i) => ({
    size, colour: i === 3 ? 'Red' : 'Black', quantity: [5, 8, 3, 6][i],
    sku: key + i, labelCode: 'V:' + key + i, priceCents: i === 3 ? 2699 : undefined,
  }))
  const where = { id: product.id }
  const read = () => db.product.findUniqueOrThrow({ where, include: { variants: true } })
  return { id: product.id, rows, read, where, cleanup: () => db.product.delete({ where }) }
}

test('legacy product writes keep one stable default and preserve price inheritance', async t => {
  const { read, where, cleanup } = await fixture()
  t.after(async () => { await cleanup() })
  const [base] = (await read()).variants
  assert.ok(base.isDefault)
  assert.equal(base.quantity, 22)
  await db.product.update({ where, data: { currentQuantity: 18, sellingPriceUsd: 30, productName: 'New name' } })
  const product = await read()
  assert.deepEqual(product.variants, [{ ...base, quantity: 18 }])
  assert.equal(product.variants[0].sellingPriceUsd ?? product.sellingPriceUsd, 30)
  await assert.rejects(db.productVariant.delete({ where: { id: base.id } }), /Cannot remove/)
})

test('concurrent allocation succeeds once, totals stay derived and split legacy writes fail', async t => {
  const { id, rows, read, where, cleanup } = await fixture()
  t.after(async () => { await cleanup() })
  const results = await Promise.allSettled([allocateVariants(id, rows), allocateVariants(id, rows)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const product = await read()
  assert.equal(product.currentQuantity, 22)
  assert.equal(product.variants.find(v => v.isDefault)?.quantity, 0)
  const variants = product.variants.filter(v => !v.isDefault).sort((a, b) => a.sku.localeCompare(b.sku))
  assert.deepEqual(variants.map(v => v.quantity), [5, 8, 3, 6])
  assert.equal(variants[3].sellingPriceUsd?.toString(), '26.99')
  await assert.rejects(db.product.update({ where, data: { currentQuantity: 21 } }), /Choose a variant/)
  await Promise.all(variants.slice(0, 2).map(v =>
    db.productVariant.update({ where: { id: v.id }, data: { quantity: { decrement: 1 } } })))
  assert.equal((await read()).currentQuantity, 20)
  await assert.rejects(db.productVariant.update({ where: { id: variants[0].id }, data: { sku: 'OTHER' } }), /permanent/)
})

test('bad counts, duplicate labels, SKUs and equivalent options roll back the whole split', async t => {
  const { id, rows, read, cleanup } = await fixture()
  t.after(async () => { await cleanup() })
  const before = await read()
  for (const change of [{ quantity: 4 }, { quantity: -1 }, { sku: rows[1].sku.toLowerCase() },
    { labelCode: rows[1].labelCode }, { colour: ' black ', size: 'm' }, { sku: 'BASE-10' }]) {
    await assert.rejects(allocateVariants(id, [{ ...rows[0], ...change }, ...rows.slice(1)]))
    assert.deepEqual(await read(), before)
  }
})
