import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import db from '../src/lib/db'
import { createSale } from '../src/lib/sales'
import { recordDebtorPayment, accountsForReview } from '../src/lib/debtors'
import { createCreditor, recordCreditorPayment } from '../src/lib/creditors'
import { recordRefund, voidRefund } from '../src/lib/sale-refunds'
import { cashBreakdown } from '../src/lib/cash-breakdown'
import { shopDayDate } from '../src/lib/shop-day'
import { loadDashboard } from '../src/lib/dashboard-response'
import { saleTotals } from '../src/lib/report-totals'

const actor = 'cycle2-' + crypto.randomUUID()
const days = ['2082-06-01', '2082-06-02', '2082-06-03']
const at = (day: string) => new Date(day + 'T12:00:00Z')
const products: number[] = []
after(async () => {
  const ids = (await db.sale.findMany({ where: { createdBy: actor } })).map(s => s.id)
  await db.saleRefund.deleteMany({ where: { saleId: { in: ids } } })
  await db.saleItem.deleteMany({ where: { saleId: { in: ids } } })
  await db.sale.deleteMany({ where: { createdBy: actor } })
  await db.stockMovement.deleteMany({ where: { productId: { in: products } } })
  await db.product.deleteMany({ where: { id: { in: products } } })
  await db.debtorTransaction.deleteMany({ where: { createdBy: actor } })
  await db.creditorTransaction.deleteMany({ where: { createdBy: actor } })
  await db.debtor.deleteMany({ where: { createdBy: actor } })
  await db.creditor.deleteMany({ where: { createdBy: actor } })
  await db.cashPosition.deleteMany({ where: { cashDate: { in: days.map(shopDayDate) }, createdBy: actor } })
  await db.$disconnect()
})

test('same names, shared or missing phones and repeat sales retain separate IDs', async () => {
  const p = await db.product.create({ data: { itemNumber: actor, productName: actor, currentQuantity: 8, sellingPriceUsd: 10 } })
  products.push(p.id)
  const input = { items: [{ productId: p.id, quantity: 1, unitPrice: 10 }], saleDate: at(days[0]),
    paymentType: 'CREDIT', creditAmount: 10, customerName: actor, createdBy: actor }
  for (const customerPhone of ['111', '111', undefined]) {
    await createSale({ ...input, customerPhone, newDebtor: true })
  }
  await assert.rejects(createSale(input), /existing account/)
  const accounts = await db.debtor.findMany({ where: { createdBy: actor }, orderBy: { id: 'asc' } })
  assert.equal(accounts.length, 3)
  const mixed = await createSale({ ...input, paymentType: 'MIXED', cashAmount: 6, creditAmount: 4, debtorId: accounts[1].id })
  assert.equal(mixed.customerPhone, '111')
  await recordRefund(db, mixed.id, { method: 'CREDIT', amount: 1, reason: 'Credit correction' }, actor, at(days[0]))
  const balances = await db.debtor.findMany({ where: { createdBy: actor }, orderBy: { id: 'asc' } })
  assert.deepEqual(balances.map(d => d.outstandingBalance), [10, 13, 10])
  await db.sale.update({ where: { id: mixed.id }, data: { customerPhone: '222' } })
  const reviewed = await accountsForReview()
  assert.equal(reviewed.find(d => d.id === accounts[1].id)?.reviewIdentity, true)
  const refund = await recordRefund(db, mixed.id, { method: 'CASH', amount: 2, reason: 'Return' }, actor, at(days[1]))
  await voidRefund(db, refund.refund.id, 'Correction', actor, at(days[2]))
  assert.equal((await cashBreakdown(days[0])).refundOut, 0)
  assert.equal((await cashBreakdown(days[1])).refundOut, 2)
  assert.equal((await cashBreakdown(days[2])).refundRestored, 2)
  assert.equal((await cashBreakdown(days[2])).refundOut, 0)
})

test('settlements reject excess and concurrent overpayment without extra cash or history', async () => {
  const debtor = await db.debtor.create({ data: { customerName: actor, createdBy: actor, outstandingBalance: 10, totalCreditAmount: 10 } })
  const creditor = await createCreditor({ creditorName: actor, totalAmountOwed: 10, createdBy: actor })
  const day = at(days[0])
  const till = () => db.cashPosition.findUniqueOrThrow({ where: { cashDate: shopDayDate(days[0]) } })
  for (const [id, pay, column] of [[debtor.id, recordDebtorPayment, 'debtorPaymentsReceived'],
    [creditor.id, recordCreditorPayment, 'creditorPaymentsMade']] as const) {
    const post = (amount: number) => pay(id, amount, '', actor, day)
    const previous = (await till())[column]
    await assert.rejects(post(11), /outstanding/)
    await assert.rejects(post(0), /positive/)
    await assert.rejects(post(0.001), /decimal/)
    const attempts = await Promise.allSettled([post(6.01), post(6.01)])
    assert.equal(attempts.filter(a => a.status === 'fulfilled').length, 1)
    assert.equal((await post(3.99)).outstandingBalance, 0)
    await assert.rejects(post(1), /settled/)
    assert.equal((await till())[column], previous + 10)
  }
  assert.equal(await db.debtorTransaction.count({ where: { debtorId: debtor.id } }), 2)
  assert.equal(await db.creditorTransaction.count({ where: { creditorId: creditor.id } }), 2)
})

test('cancelled sales and voided refunds do not reduce recognised sales twice', () => {
  const row = { id: 1, status: 'ACTIVE', saleDate: days[0], customerName: null, paymentType: 'CASH', totalAmount: 10, items: [], refunds: [
    { amount: 2, method: 'CASH', voidedAt: null }, { amount: 3, method: 'CASH', voidedAt: days[2] }] }
  assert.deepEqual(saleTotals([row, { ...row, status: 'CANCELLED' }]), { gross: 10, refunded: 2, voided: 3, net: 8 })
})

test('dashboard differentiates errors from confirmed zeros and can recover', async () => {
  assert.equal((await loadDashboard(async () => { throw Error('offline') })).status, 'failed')
  const run = async (body: unknown, status = 200) => (await loadDashboard(async () => Response.json(body, { status }))).status
  assert.equal(await run({}, 401), 'expired')
  assert.equal(await run({}, 500), 'failed')
  assert.equal(await run({ lowStockItems: [] }), 'failed')
  assert.equal(await run({ today: days[0], lowStockItems: [], todaySales: 0, totalStockQty: 0, totalStockValue: 0,
    totalPotentialSales: 0, todayExpenses: 0, expectedCash: 0, cashVariance: 0, creditOutstanding: 0,
    creditorsOutstanding: 0, estimatedGrossProfit: 0, todayCreditSales: 0, todayRefunds: 0 }), 'ready')
})
