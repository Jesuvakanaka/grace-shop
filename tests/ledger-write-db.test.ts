import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import db from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { recordRefund } from '../src/lib/sale-refunds'
import { createSale } from '../src/lib/sales'
import { createOrUpdateDayClosing, closeDayClosing, getDayClosingSummary, reviewKey } from '../src/lib/closing'
import { updateCashFields, setActualCash, getOrCreateCashPosition } from '../src/lib/cash'
import { recordDebtorPayment } from '../src/lib/debtors'
import { createCreditor, recordCreditorPayment } from '../src/lib/creditors'
import { POST as postSale } from '../src/app/api/sales/route'
import { POST as sign } from '../src/app/api/closing/[id]/close/route'
import { shopDayDate } from '../src/lib/shop-day'
import { shopToday } from '../src/lib/shop-day-db'

const actor = 'zp1146-tests'
const days = ['2081-04-11', '2081-04-12', '2081-04-13', '2081-04-14', '2081-04-15', '2081-04-16']
const at = (day: string) => new Date(day + 'T12:00:00Z')
const ids: number[] = []
let token: string
const request = (body: unknown) => new Request('http://localhost/api/test', {
  method: 'POST', headers: { cookie: 'auth-token=' + token, 'content-type': 'application/json' }, body: JSON.stringify(body),
})
async function product(qty: number) {
  const row = await db.product.create({ data: { itemNumber: actor + ids.length, productName: actor, currentQuantity: qty, sellingPriceUsd: 10 } })
  ids.push(row.id)
  return row.id
}
const sale = (productId: number, day: string) => ({
  items: [{ productId, quantity: 1, unitPrice: 10 }], saleDate: at(day), paymentType: 'CASH', cashAmount: 10, createdBy: actor,
})
before(async () => {
  token = await createToken(919191, actor, 'OWNER')
})
after(async () => {
  const sales = await db.sale.findMany({ where: { createdBy: actor }, select: { id: true } })
  await db.saleRefund.deleteMany({ where: { saleId: { in: sales.map(s => s.id) } } })
  await db.saleItem.deleteMany({ where: { saleId: { in: sales.map(s => s.id) } } })
  await db.sale.deleteMany({ where: { createdBy: actor } })
  await db.stockMovement.deleteMany({ where: { productId: { in: ids } } })
  await db.product.deleteMany({ where: { id: { in: ids } } })
  await db.dayClosing.deleteMany({ where: { closingDate: { in: days.map(shopDayDate) } } })
  await db.cashPosition.deleteMany({ where: { cashDate: { in: days.map(shopDayDate) } } })
  await db.debtorTransaction.deleteMany({ where: { createdBy: actor } })
  await db.creditorTransaction.deleteMany({ where: { createdBy: actor } })
  await db.debtor.deleteMany({ where: { createdBy: actor } })
  await db.creditor.deleteMany({ where: { createdBy: actor } })
  await db.$disconnect()
})

test('reject a mismatched payment and repeated lines exceeding stock before posting', async () => {
  const id = await product(3)
  const input = sale(id, days[0])
  const line = { ...input.items[0], quantity: 2 }
  assert.equal((await postSale(request({ ...input, cashAmount: 1 }))).status, 400)
  assert.equal((await postSale(request({ ...input, items: [line, line], cashAmount: 40 }))).status, 409)
  for (const quantity of [0, -1, 1.5]) {
    await assert.rejects(createSale({ ...input, items: [{ ...line, quantity }] }), /whole quantity/)
  }
  assert.equal(await db.stockMovement.count({ where: { productId: id } }), 0)
  assert.equal(await db.sale.count({ where: { createdBy: actor } }), 0)
  await db.product.update({ where: { id }, data: { sellingPriceUsd: 0.1 } })
  const result = await createSale({ ...input, items: [{ ...line, quantity: 3, unitPrice: 0.1 }], cashAmount: 0.1 * 3 })
  assert.equal(result.totalAmount, 0.3)
  assert.equal((await db.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 0)
})

test('zero survives draft and sign-off, a changed draft cannot close, and signed figures stay final', async () => {
  const day = days[1]
  const input = sale(await product(5), day)
  await updateCashFields(day, { openingCash: 0 })
  const blank = await createOrUpdateDayClosing(day, {})
  assert.equal(blank.actualCountedCash, null)
  for (const actualCountedCash of [null, '', -1, '0', 0.001]) {
    const res = await sign(request({ signOffName: actor, actualCountedCash }), { params: Promise.resolve({ id: String(blank.id) }) })
    assert.equal(res.status, 400)
  }
  await createSale(input)
  await assert.rejects(closeDayClosing(blank.id, actor, 0), /Figures changed/)
  await assert.rejects(createOrUpdateDayClosing(day, { reviewed: reviewKey(blank) }), /Figures changed/)
  await setActualCash(day, 0)
  assert.equal((await getDayClosingSummary(day)).actualCountedCash, 0)
  const draft = await createOrUpdateDayClosing(day, { actualCountedCash: 0 })
  assert.equal(draft.cashVariance, -10)
  const signed = await Promise.allSettled([closeDayClosing(draft.id, actor, 0), closeDayClosing(draft.id, actor, 0)])
  assert.equal(signed.filter(s => s.status === 'fulfilled').length, 1)
  assert.equal((await getOrCreateCashPosition(day)).variance, -10)
  assert.equal((await postSale(request(input))).status, 409)
  await assert.rejects(setActualCash(day, 10), /already closed/)
  await assert.rejects(createOrUpdateDayClosing(day, {}), /already closed/)
  assert.equal((await getOrCreateCashPosition(day)).expectedClosingCash, 10)
})

test('one last unit can sell only once while recalculating cash', async () => {
  const day = days[2]
  const input = sale(await product(1), day)
  await updateCashFields(day, { openingCash: 0 })
  const results = await Promise.allSettled([createSale(input), updateCashFields(day, { otherCashIn: 2 }), createSale(input)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 2)
  assert.equal((await getOrCreateCashPosition(day)).expectedClosingCash, 12)
  assert.equal(await db.stockMovement.count({ where: { productId: input.items[0].productId } }), 1)
})

test('a racing sale and close cannot both commit against the original draft', async () => {
  const day = days[3]
  const input = sale(await product(2), day)
  const draft = await createOrUpdateDayClosing(day, {})
  const results = await Promise.allSettled([closeDayClosing(draft.id, actor, 0), createSale(input)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const till = await getOrCreateCashPosition(day)
  assert.equal(till.cashSales, results[1].status === 'fulfilled' ? 10 : 0)
})

test('concurrent settlements retain both payments and reconcile the till', async () => {
  const today = await shopToday(db)
  const before = await getOrCreateCashPosition(today)
  const debtor = await db.debtor.create({ data: { customerName: actor, createdBy: actor, outstandingBalance: 30, totalCreditAmount: 30 } })
  const creditor = await createCreditor({ creditorName: actor, totalAmountOwed: 30, createdBy: actor })
  try {
    await Promise.all([5, 10].flatMap(amount => [
      recordDebtorPayment(debtor.id, amount, '', actor), recordCreditorPayment(creditor.id, amount, '', actor),
    ]))
    assert.equal((await db.debtor.findUniqueOrThrow({ where: { id: debtor.id } })).outstandingBalance, 15)
    assert.equal((await db.creditor.findUniqueOrThrow({ where: { id: creditor.id } })).outstandingBalance, 15)
    const till = await getOrCreateCashPosition(today)
    assert.equal(till.debtorPaymentsReceived, before.debtorPaymentsReceived + 15)
    assert.equal(till.creditorPaymentsMade, before.creditorPaymentsMade + 15)
  } finally {
    await db.cashPosition.update({ where: { id: before.id }, data: {
      debtorPaymentsReceived: before.debtorPaymentsReceived, creditorPaymentsMade: before.creditorPaymentsMade,
      expectedClosingCash: before.expectedClosingCash,
    } })
  }
})

test('a later refund leaves the signed mixed sale intact and closed-day debt collections are refused', async () => {
  const day = days[4]
  await updateCashFields(day, { openingCash: 0 })
  const input = sale(await product(1), day)
  const original = await createSale({ ...input, paymentType: 'MIXED', cashAmount: 6, creditAmount: 4, customerName: actor + '-mixed' })
  const debtor = await db.debtor.findFirstOrThrow({ where: { customerName: actor + '-mixed' } })
  const draft = await createOrUpdateDayClosing(day, { actualCountedCash: 6 })
  await closeDayClosing(draft.id, actor, 6)
  await assert.rejects(recordDebtorPayment(debtor.id, 1, '', actor, at(day)), /already closed/)
  assert.equal((await db.debtor.findUniqueOrThrow({ where: { id: debtor.id } })).outstandingBalance, 4)
  const refund = { method: 'CASH', amount: 2, reason: 'Returned item' }
  await assert.rejects(recordRefund(db, original.id, refund, actor, at(day)), /already closed/)
  await recordRefund(db, original.id, refund, actor, at(days[5]))
  assert.equal((await getOrCreateCashPosition(day)).expectedClosingCash, 6)
  assert.equal((await getOrCreateCashPosition(days[5])).expectedClosingCash, 4)
})
