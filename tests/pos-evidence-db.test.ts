import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import sharp from 'sharp'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { reservePayment } from '../src/lib/payment-allocations'
import { purgeExpiredEvidence } from '../src/lib/pos/evidence'
import { isValidImageKey } from '../src/lib/storage/keys'
import { GET as list } from '../src/app/api/pos/evidence/route'
import { GET, POST } from '../src/app/api/pos/evidence/[id]/route'

test('private merchant copies on synthetic payment allocations', async t => {
  const previous = { ...process.env }
  const shop = 'demo-' + randomUUID().slice(0, 8)
  process.env.GRACE_SHOP_KEY = shop
  process.env.GRACE_POS_ENABLED = 'true'
  process.env.GRACE_EVIDENCE_RETENTION_DAYS = '30'
  t.after(() => {
    for (const key of ['GRACE_SHOP_KEY', 'GRACE_POS_ENABLED', 'GRACE_EVIDENCE_RETENTION_DAYS']) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  })
  const staff = await createToken(31, 'cashier', 'STAFF')
  const other = await createToken(32, 'other', 'STAFF')
  const owner = await createToken(33, 'owner', 'OWNER')
  const sale = await db.sale.create({ data: { createdBy: 'cashier', paymentType: 'POS', status: 'PENDING', saleDate: new Date(), totalAmount: 130 } })
  const account = await db.paymentAccount.create({ data: { code: randomUUID().toUpperCase(), channel: 'ECOCASH' } })
  const input = { saleId: sale.id, accountId: account.id, requestKey: randomUUID(), currency: 'USD' as const,
    amountCents: 6500, providerReference: ' tx- 01a ' }
  const payment = await reservePayment(input)
  const context = { params: Promise.resolve({ id: String(payment.id) }) }
  const url = 'http://localhost/api/pos/evidence?sale=' + sale.id
  const req = (token: string, bytes?: Uint8Array, mime = 'image/png') => new Request(url, {
    headers: { cookie: 'auth-token=' + token, 'content-type': mime },
    method: bytes ? 'POST' : 'GET', body: bytes && new Uint8Array(bytes),
  })
  const image = await sharp({ create: { width: 300, height: 180, channels: 3, background: 'white' } })
    .withMetadata().png().toBuffer()
  await t.test('reference normalization and unique account reference', async () => {
    assert.equal(payment.providerReference, 'TX-01A')
    assert.equal((await reservePayment({ ...input, providerReference: 'TX-01A' })).id, payment.id)
    await assert.rejects(reservePayment({ ...input, requestKey: randomUUID(), providerReference: ' Tx-01A' }), { code: 'P2002' })
  })
  await t.test('reject invalid files, oversize, wrong staff and missing session before persistence', async () => {
    assert.equal((await POST(req('', image), context)).status, 401)
    assert.equal((await POST(req(other, image), context)).status, 404)
    assert.equal((await POST(req(staff, image, 'application/pdf'), context)).status, 415)
    assert.equal((await POST(req(staff, Buffer.from('<svg/>')), context)).status, 415)
    assert.equal((await POST(req(staff, image, 'image/jpeg'), context)).status, 415)
    assert.equal((await POST(req(staff, new Uint8Array(5242881)), context)).status, 413)
    assert.equal(await db.paymentEvidence.count(), 0)
  })
  await t.test('parallel retries save one private object without changing sale or payment', async () => {
    const results = await Promise.all([1, 2].map(() => POST(req(staff, image), context)))
    assert.deepEqual(results.map(r => r.status).sort(), [200, 201])
    assert.deepEqual(await results[0].json(), { attached: true })
    assert.equal(await db.paymentEvidence.count(), 1)
    const record = await db.paymentEvidence.findUniqueOrThrow({ where: { paymentId: payment.id } })
    assert.equal(record.uploadedBy, 31)
    assert.equal(record.source, 'ECOCASH')
    assert.equal(isValidImageKey(record.objectKey), false)
    assert.equal(await db.salePayment.count({ where: { saleId: sale.id } }), 1)
    assert.equal((await db.salePayment.findUniqueOrThrow({ where: { id: payment.id } })).state, 'PENDING')
    assert.equal((await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).status, 'PENDING')
    assert.equal((await POST(req(owner, image), context)).status, 409)
  })
  await t.test('owner-only read, no private fields in search and no EXIF', async () => {
    assert.equal((await GET(req(staff), context)).status, 403)
    assert.equal((await GET(req(''), context)).status, 401)
    assert.deepEqual(await (await list(req(other))).json(), [])
    const rows = await (await list(req(owner))).json()
    assert.equal(rows.length, 1)
    assert.doesNotMatch(JSON.stringify(rows), /TX-01A|objectKey|digest|image|url|cashier/i)
    const res = await GET(req(owner), context)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('cache-control')!, /no-store/)
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata()
    assert.equal(meta.format, 'jpeg')
    assert.equal(meta.exif, undefined)
    process.env.GRACE_SHOP_KEY = 'another'
    assert.equal((await GET(req(owner), context)).status, 403)
    assert.equal((await GET(req(await createToken(33, 'owner', 'OWNER')), context)).status, 404)
    process.env.GRACE_SHOP_KEY = shop
  })
  await t.test('expiry denies access and clears bytes while preserving metadata', async () => {
    await db.paymentEvidence.update({ where: { paymentId: payment.id }, data: {
      createdAt: new Date('2020-01-01'), expiresAt: new Date('2020-02-01'),
    } })
    assert.equal((await GET(req(owner), context)).status, 404)
    assert.equal((await purgeExpiredEvidence()).count, 1)
    assert.equal((await db.paymentEvidence.findUniqueOrThrow({ where: { paymentId: payment.id } })).image, null)
    process.env.GRACE_POS_ENABLED = 'false'
    assert.equal((await list(req(owner))).status, 404)
  })
})
