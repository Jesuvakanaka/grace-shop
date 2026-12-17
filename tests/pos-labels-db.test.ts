import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import sharp from 'sharp'
import { BarcodeFormat, BinaryBitmap, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { allocateVariants } from '../src/lib/products/variants'
import { GET as lookup } from '../src/app/api/pos/labels/route'
import { GET as print } from '../src/app/api/pos/labels/[id]/print/route'
import { POST as sell } from '../src/app/api/sales/route'

async function decode(svg: string) {
  const { data, info } = await sharp(Buffer.from(svg), { density: 144 })
    .flatten({ background: 'white' }).greyscale().raw().toBuffer({ resolveWithObject: true })
  return new MultiFormatReader().decode(new BinaryBitmap(new HybridBinarizer(
    new RGBLuminanceSource(new Uint8ClampedArray(data), info.width, info.height),
  )))
}

test('Vyara owner labels and exact register lookup', async t => {
  const old = process.env.GRACE_POS_ENABLED
  t.after(() => {
    if (old === undefined) delete process.env.GRACE_POS_ENABLED
    else process.env.GRACE_POS_ENABLED = old
  })
  const owner = await createToken(41, 'owner', 'OWNER')
  const staff = await createToken(42, 'clerk', 'STAFF')
  const request = (token: string, code = '', body?: object) => new Request('http://localhost/api/pos/labels?code=' + encodeURIComponent(code), {
    headers: { cookie: 'auth-token=' + token }, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
  const prefix = randomUUID().slice(0, 8).toUpperCase()
  const product = await db.product.create({ data: { itemNumber: prefix, productName: 'Dress <script>',
    sellingPriceUsd: 25, unitCostUsd: 4, currentQuantity: 3 }, include: { variants: true } })
  const [large, medium] = await allocateVariants(product.id, ['L', 'M'].map(size => ({
    size, colour: 'Black', sku: prefix + '-' + size, labelCode: 'V:' + prefix + size, quantity: size === 'M' ? 2 : 1,
    priceCents: size === 'M' ? 2750 : undefined,
  })))
  const params = { params: Promise.resolve({ id: String(medium.id) }) }
  process.env.GRACE_POS_ENABLED = 'false'
  assert.equal((await print(request(owner), params)).status, 404)
  process.env.GRACE_POS_ENABLED = 'true'
  await t.test('owner only printing, unauthenticated lookup rejected', async () => {
    assert.equal((await print(request(staff), params)).status, 403)
    assert.equal((await lookup(request('', medium.sku))).status, 401)
  })
  await t.test('decode printed QR and Code 128 and match manual SKU to black M', async () => {
    const response = await print(request(owner), params)
    assert.equal(response.status, 200)
    const html = await response.text()
    assert.match(html, /Black · M/)
    assert.match(html, /USD 27.50/)
    assert.doesNotMatch(html, /<script>/)
    const symbols = html.match(/<svg[\s\S]*?<\/svg>/g) ?? []
    const decoded = await Promise.all(symbols.map(decode))
    assert.deepEqual(decoded.map(r => r.getBarcodeFormat()), [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128])
    for (const code of [...decoded.map(r => r.getText()), medium.sku.toLowerCase(), medium.labelCode]) {
      const res = await lookup(request(staff, code))
      const row = await res.json()
      assert.deepEqual([row.id, row.size, row.colour, row.sellingPriceUsd], [medium.id, 'M', 'Black', 27.5])
      assert.doesNotMatch(JSON.stringify(row), /unitCost|wholesale|notes|createdBy/i)
    }
    assert.equal((await (await lookup(request(staff, large.sku))).json()).sellingPriceUsd, 25)
  })
  const sale = (unitPrice: number) => sell(request(staff, '', { paymentType: 'CASH', cashAmount: unitPrice,
    items: [{ productId: product.id, variantId: medium.id, quantity: 1, unitPrice }] }))
  await t.test('stale price rejected before stock changes, fresh price accepted', async () => {
    await db.productVariant.update({ where: { id: medium.id }, data: { sellingPriceUsd: 29 } })
    assert.equal((await sale(27.5)).status, 409)
    assert.equal((await sale(29)).status, 201)
    assert.equal((await db.productVariant.findUniqueOrThrow({ where: { id: medium.id } })).quantity, 1)
  })
  await t.test('retired, unknown and superseded base codes cannot substitute another size', async () => {
    await db.productVariant.update({ where: { id: medium.id }, data: { labelRetiredAt: new Date() } })
    for (const code of [medium.sku, medium.labelCode, product.variants[0].labelCode, prefix, 'V:' + prefix + 'X']) {
      assert.equal((await lookup(request(staff, code))).status, 404)
    }
    assert.equal((await print(request(owner), params)).status, 404)
    assert.equal((await sale(29)).status, 409)
    assert.equal((await lookup(request(staff, large.sku))).status, 200)
  })
})
