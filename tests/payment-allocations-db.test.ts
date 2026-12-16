import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import db from '../src/lib/db'
import { legacyAllocations, reservePayment } from '../src/lib/payment-allocations'

test('legacy receipts are read without creating new payments', async t => {
  const actor = randomUUID()
  t.after(async () => { await db.sale.deleteMany({ where: { createdBy: actor } }) })
  for (const [paymentType, cashAmount, creditAmount] of [
    ['CASH', 10, 0], ['CREDIT', 0, 10], ['MIXED', 3.25, 6.75],
  ] as const) {
    const sale = await db.sale.create({ data: { saleDate: new Date(), paymentType, cashAmount,
      creditAmount, totalAmount: 10, createdBy: actor } })
    const expected = [
      { channel: 'CASH', amountCents: cashAmount * 100 },
      { channel: 'CREDIT', amountCents: creditAmount * 100 },
    ].filter(r => r.amountCents > 0)
    assert.deepEqual(legacyAllocations(sale), expected)
    assert.deepEqual(legacyAllocations({ ...sale, status: 'CANCELLED' }), [])
    await assert.rejects(reservePayment({ saleId: sale.id, accountId: 1, requestKey: randomUUID(),
      currency: 'USD', amountCents: 100 }), /pending POS sale/)
    assert.equal(await db.salePayment.count({ where: { saleId: sale.id } }), 0)
  }
})

test('parallel retries share a result, references belong to one account and pending amounts reserve the balance', async t => {
  const prefix = randomUUID().toUpperCase()
  const sale = await db.sale.create({ data: {
    saleDate: new Date(), paymentType: 'POS', status: 'PENDING', totalAmount: 100,
  } })
  const saleId = sale.id
  t.after(async () => {
    await db.salePayment.deleteMany({ where: { saleId } })
    await db.sale.delete({ where: { id: saleId } })
    await db.paymentAccount.deleteMany({ where: { code: { startsWith: prefix } } })
  })
  const [a, b, till] = await Promise.all((['ECOCASH', 'CARD_CLEARING', 'CASH'] as const).map(channel =>
    db.paymentAccount.create({ data: { code: prefix + channel, channel } })))
  const request = { saleId, accountId: a.id, currency: 'USD', amountCents: 3000,
    requestKey: randomUUID(), providerReference: ' TX-001 ' } as const
  const [first, retry] = await Promise.all([reservePayment(request), reservePayment(request)])
  assert.deepEqual(first, retry)
  assert.equal(first.state, 'PENDING')
  assert.equal(first.providerReference, 'TX-001')
  await assert.rejects(reservePayment({ ...request, amountCents: 2999 }), /different payment/)
  await assert.rejects(reservePayment({ ...request, requestKey: randomUUID(), providerReference: 'TX-001' }),
    { code: 'P2002' })
  await reservePayment({ ...request, requestKey: randomUUID(), accountId: b.id })
  const cash = { saleId, accountId: till.id, currency: 'USD', amountCents: 4000 } as const
  const attempts = await Promise.allSettled([1, 2].map(() => reservePayment({ ...cash, requestKey: randomUUID() })))
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1)
  await assert.rejects(reservePayment({ ...cash, requestKey: randomUUID(), amountCents: 1 }), /exceeds/)
  assert.equal(await db.salePayment.count({ where: { saleId } }), 3)
  assert.deepEqual(await reservePayment(request), first)
})
