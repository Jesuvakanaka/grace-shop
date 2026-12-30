// ZP-1125 condition 4: the every-minute walk. Every minute from the start of S-2 to the end of S+2 gets a sale, a cash
// refund, a refund void, a debtor payment, an expense and a stock movement. Each one must show on exactly the shop day
// that dayOf names, on every read path: the sales list, expenses, stock movements, the day closing, the dashboard and
// the marketing sales report. The write paths that open a day's till (ensureCashPosition, so sales, refunds, voids,
// debtor and creditor payments and expenses) must pick that same day for every minute too. Run in a far-away time zone
// so nothing can lean on the server's clock zone.
process.env.TZ = 'America/New_York'
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import { addShopDays, shopDayDate, shopDayOf, shopDayWindow, type ShopCalendar } from '../src/lib/shop-day'
import { setShopCalendarForTests } from '../src/lib/shop-day-db'
import { ensureCashPosition } from '../src/lib/cash-position'
import { createSale, getSales } from '../src/lib/sales'
import { createExpense, getExpenses } from '../src/lib/expenses'
import { getStockMovements } from '../src/lib/stock'
import { recordDebtorPayment } from '../src/lib/debtors'
import { recordRefund, voidRefund } from '../src/lib/sale-refunds'
import { dayFacts, getDayClosingSummary } from '../src/lib/closing'
import { getDashboardData } from '../src/lib/dashboard'
import { marketingSalesReport } from '../src/lib/marketing/sale-attribution'
import { importedSaleFields } from '../src/lib/import/importer'
import { mapSalesRow } from '../src/lib/import/mappers/business-control'

const S = '2033-06-15'
const CAL: ShopCalendar = { harareFrom: S }
const DAYS = [-2, -1, 0, 1, 2].map((n) => addShopDays(S, n))
const FROM = shopDayWindow(DAYS[0], CAL).gte.getTime()
const TO = shopDayWindow(DAYS[4], CAL).lt.getTime()
const MIN = 60_000
const MINUTES = Array.from({ length: (TO - FROM) / MIN }, (_, i) => new Date(FROM + i * MIN))
const ACTOR = 'zp1125-walk'
const TAG = `ZP1125-${Date.now().toString(36)}`
const VOID_AFTER = 37 // minutes: some voids fall on the next day
const range = { gte: new Date(FROM - 86_400_000 * 20), lt: new Date(TO + 86_400_000 * 2) }

const ids = { products: [] as number[], sales: [] as number[], debtors: [] as number[], creditors: [] as number[] }
const perDay = <T>(f: (d: string) => T) => Object.fromEntries(DAYS.map((d) => [d, f(d)])) as Record<string, T>
const minutesOn = perDay((d) => MINUTES.filter((t) => shopDayOf(t, CAL) === d).length)
const voidsOn = perDay((d) => MINUTES.filter((t, i) => i + VOID_AFTER < MINUTES.length && shopDayOf(new Date(t.getTime() + VOID_AFTER * MIN), CAL) === d).length)

async function cleanup() {
  const saleIds = (await prisma.sale.findMany({ where: { createdBy: ACTOR }, select: { id: true } })).map((s) => s.id)
  await prisma.saleRefund.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } })
  await prisma.expense.deleteMany({ where: { description: { startsWith: 'ZP1125-' } } })
  await prisma.stockMovement.deleteMany({ where: { product: { itemNumber: { startsWith: 'ZP1125-' } } } })
  await prisma.debtorTransaction.deleteMany({ where: { debtor: { customerName: { startsWith: 'ZP1125 ' } } } })
  await prisma.debtor.deleteMany({ where: { customerName: { startsWith: 'ZP1125 ' } } })
  await prisma.creditorTransaction.deleteMany({ where: { creditor: { creditorName: { startsWith: 'ZP1125 ' } } } })
  await prisma.creditor.deleteMany({ where: { creditorName: { startsWith: 'ZP1125 ' } } })
  await prisma.product.deleteMany({ where: { itemNumber: { startsWith: 'ZP1125-' } } })
  await prisma.cashPosition.deleteMany({ where: { cashDate: range } })
  await prisma.dayClosing.deleteMany({ where: { closingDate: range } })
}

before(async () => {
  setShopCalendarForTests(CAL)
  await cleanup()
  const p = await prisma.product.create({ data: { itemNumber: `${TAG}-bulk`, productName: 'Walk bulk', currentQuantity: 100_000, sellingPriceUsd: 10 } })
  const p2 = await prisma.product.create({ data: { itemNumber: `${TAG}-till`, productName: 'Walk till', currentQuantity: 1_000, sellingPriceUsd: 10 } })
  ids.products.push(p.id, p2.id)
  // A parent sale before the walk, for the refunds; a debtor whose opening balance the payments pay off.
  const parent = await prisma.sale.create({ data: { saleDate: new Date(FROM - 10 * 86_400_000), paymentType: 'CASH', totalAmount: 100_000, cashAmount: 100_000, createdBy: ACTOR } })
  const debtor = await prisma.debtor.create({ data: { customerName: `ZP1125 walk debtor`, totalCreditAmount: 1_000_000, outstandingBalance: 1_000_000 } })
  ids.debtors.push(debtor.id)
  await prisma.sale.createMany({ data: MINUTES.map((t) => ({ saleDate: t, paymentType: 'CASH', totalAmount: 1, cashAmount: 1, createdBy: ACTOR })) })
  await prisma.saleRefund.createMany({ data: MINUTES.map((t, i) => ({ saleId: parent.id, refundDate: t, amount: 2, method: 'CASH', reason: 'walk', createdBy: ACTOR, voidedAt: i + VOID_AFTER < MINUTES.length ? new Date(t.getTime() + VOID_AFTER * MIN) : null })) })
  await prisma.debtorTransaction.createMany({ data: MINUTES.map((t) => ({ debtorId: debtor.id, transactionDate: t, transactionType: 'PAYMENT', amount: 3 })) })
  await prisma.expense.createMany({ data: MINUTES.map((t) => ({ expenseDate: t, category: 'Other', description: `${TAG} bulk`, amount: 1 })) })
  await prisma.stockMovement.createMany({ data: MINUTES.map((t) => ({ productId: p.id, movementDate: t, movementType: 'ADJUSTMENT', quantity: -1 })) })
})

after(async () => {
  await cleanup()
  setShopCalendarForTests(null)
  await prisma.$disconnect()
})

describe('every minute from S-2 to S+2 (day S is 22 hours)', () => {
  test('the walk covers five days, and day S has 22 hours of minutes', () => {
    assert.deepStrictEqual(Object.values(minutesOn), [1440, 1440, 1320, 1440, 1440])
    assert.strictEqual(MINUTES.length, 7080)
  })

  test('sales list, expenses and stock movements: each minute on the day dayOf names, and nowhere else', async () => {
    const [bulk] = ids.products
    for (const d of DAYS) {
      const sales = (await getSales(d)).filter((s) => s.createdBy === ACTOR)
      assert.strictEqual(sales.length, minutesOn[d], `sales on ${d}`)
      assert.ok(sales.every((s) => shopDayOf(s.saleDate, CAL) === d), `every sale listed on ${d} belongs to ${d}`)
      const exp = (await getExpenses(d)).filter((e) => e.description === `${TAG} bulk`)
      assert.strictEqual(exp.length, minutesOn[d], `expenses on ${d}`)
      assert.ok(exp.every((e) => shopDayOf(e.expenseDate, CAL) === d))
      const moves = await getStockMovements(bulk, d, d)
      assert.strictEqual(moves.length, minutesOn[d], `stock movements on ${d}`)
      assert.ok(moves.every((m) => shopDayOf(m.movementDate, CAL) === d))
    }
    assert.strictEqual((await getStockMovements(bulk, DAYS[0], DAYS[4])).length, MINUTES.length, 'the whole span, once each')
  })

  test('day closing figures: the sales and expenses of each day, and day S says it is 22 hours', async () => {
    for (const d of DAYS) {
      const s = await getDayClosingSummary(d)
      assert.strictEqual(s.totalCashSales, minutesOn[d], `cash sales on ${d}`)
      assert.strictEqual(s.totalExpenses, minutesOn[d], `expenses on ${d}`)
      assert.strictEqual(s.closingDate.toISOString(), shopDayDate(d).toISOString())
      const f = await dayFacts(d)
      assert.strictEqual(f.hours, d === S ? 22 : 24)
      assert.strictEqual(Boolean(f.dayNote), d === S)
    }
  })

  test('the marketing sales report: sales, debtor payments, refunds and voids on their own days', async () => {
    for (const d of DAYS) {
      const r = await marketingSalesReport(prisma, { from: d, to: d })
      assert.strictEqual(r.allShop.salesCount, minutesOn[d], `sales counted on ${d}`)
      assert.strictEqual(r.allShop.collected, minutesOn[d] * (1 + 3), `cash sales and debtor payments collected on ${d}`)
      assert.strictEqual(r.notASale.collected, minutesOn[d] * 3, `debtor payments on ${d}`)
      assert.strictEqual(r.allShop.refunded, minutesOn[d] * 2, `refunds on ${d}`)
      assert.strictEqual(r.allShop.corrected, voidsOn[d] * 2, `voids on ${d}`)
      assert.ok(r.reconciles)
    }
    const all = await marketingSalesReport(prisma, { from: DAYS[0], to: DAYS[4] })
    assert.strictEqual(all.allShop.salesCount, MINUTES.length)
    assert.strictEqual(all.allShop.refunded, MINUTES.length * 2)
  })

  test('the till: for every minute, the cash position opened is the one of the day dayOf names', async () => {
    const seen = new Map<string, number>()
    for (const t of MINUTES) {
      const pos = await ensureCashPosition(prisma, t)
      const d = shopDayOf(t, CAL)
      assert.strictEqual(pos.cashDate.toISOString(), shopDayDate(d).toISOString(), t.toISOString())
      if (seen.has(d)) assert.strictEqual(seen.get(d), pos.id, `one row for ${d}`)
      seen.set(d, pos.id)
    }
    assert.deepStrictEqual([...seen.keys()], DAYS)
  })
})

describe('the real write paths either side of every day boundary', () => {
  test('sales, refunds, voids, debtor payments and expenses land in the right till and closing', async () => {
    const till = ids.products[1]
    // One minute before and at each boundary, and 00:30 in Harare the day after S.
    const moments = DAYS.flatMap((d) => { const g = shopDayWindow(d, CAL).gte.getTime(); return [g - MIN, g] })
      .concat([new Date('2033-06-16T22:30:00Z').getTime()])
      .filter((t) => t >= FROM && t < TO - MIN)
      .map((t) => new Date(t))
    await prisma.cashPosition.deleteMany({ where: { cashDate: range } })
    const want = perDay(() => ({ cashSales: 0, refundsPaid: 0, debtorPaymentsReceived: 0, expensesPaid: 0 }))
    const add = (t: Date, k: keyof (typeof want)[string], v: number) => { want[shopDayOf(t, CAL)][k] += v }
    const debtor = ids.debtors[0]
    for (const t of moments) {
      const sale = await createSale({ saleDate: t, paymentType: 'CASH', items: [{ productId: till, quantity: 1, unitPrice: 10 }], cashAmount: 10, createdBy: ACTOR })
      add(t, 'cashSales', 10)
      const { refund } = await recordRefund(prisma, sale.id, { amount: 4, method: 'CASH', reason: 'walk at the boundary' }, ACTOR, t)
      add(t, 'refundsPaid', 4)
      const voidAt = new Date(t.getTime() + MIN)
      await voidRefund(prisma, refund.id, 'walk void', ACTOR, voidAt)
      add(voidAt, 'refundsPaid', -4)
      await recordDebtorPayment(debtor, 2, 'walk', ACTOR, t)
      add(t, 'debtorPaymentsReceived', 2)
      await createExpense({ expenseDate: t, category: 'Other', description: `${TAG} till`, amount: 3, createdBy: ACTOR })
      add(t, 'expensesPaid', 3)
    }
    for (const d of DAYS) {
      const pos = await prisma.cashPosition.findUnique({ where: { cashDate: shopDayDate(d) } })
      const got = { cashSales: pos?.cashSales ?? 0, refundsPaid: pos?.refundsPaid ?? 0, debtorPaymentsReceived: pos?.debtorPaymentsReceived ?? 0, expensesPaid: pos?.expensesPaid ?? 0 }
      assert.deepStrictEqual(got, want[d], `till of ${d}`)
      const sum = await getDayClosingSummary(d)
      assert.strictEqual(sum.refundsPaid, want[d].refundsPaid)
      assert.strictEqual(sum.debtorPaymentsReceived, want[d].debtorPaymentsReceived)
    }
  })

  test('00:30 in Harare on the day after S: the sale is on that day everywhere, and the dashboard calls it today', async () => {
    const t = new Date('2033-06-16T22:30:00Z') // 00:30 on 17 June in Harare
    const day = '2033-06-17'
    assert.strictEqual(shopDayOf(t, CAL), day)
    await prisma.product.update({ where: { id: ids.products[1] }, data: { sellingPriceUsd: 25 } })
    const sale = await createSale({ saleDate: t, paymentType: 'CASH', items: [{ productId: ids.products[1], quantity: 1, unitPrice: 25 }], cashAmount: 25, createdBy: ACTOR, notes: 'ZP1125 00:30' })
    assert.ok((await getSales(day)).some((s) => s.id === sale.id), 'sales list of the 17th')
    assert.ok(!(await getSales('2033-06-16')).some((s) => s.id === sale.id), 'not on the 16th')
    assert.ok((await getStockMovements(ids.products[1], day, day)).some((m) => m.referenceId === sale.id), 'stock movement on the 17th')
    const dash = await getDashboardData(new Date(t.getTime() + 5 * MIN))
    assert.strictEqual(dash.today, day)
    const listed = (await getSales(day)).filter((s) => s.createdBy === ACTOR).reduce((a, s) => a + s.totalAmount, 0)
    assert.strictEqual(dash.todaySales, listed)
    const report = await marketingSalesReport(prisma, { from: day, to: day })
    assert.ok(report.uncredited.sales.some((s) => s.saleId === sale.id && s.saleDate === day), 'marketing report of the 17th')
  })
})

describe('imported sales', () => {
  test('a date alone stays on that day; a date with a time is Harare time, so 00:30 is on its own date after S', () => {
    assert.strictEqual(shopDayOf(importedSaleFields({ amount: 5, date: '2033-06-17' }).saleDate, CAL), '2033-06-17')
    assert.strictEqual(shopDayOf(importedSaleFields({ amount: 5, date: '2033-06-17 00:30' }).saleDate, CAL), '2033-06-17')
    assert.strictEqual(shopDayOf(importedSaleFields({ amount: 5, date: '2033-06-14 01:00' }).saleDate, CAL), '2033-06-13', 'before S the old UTC day, as the till counted it')
    const mapped = mapSalesRow({ Date: '2033-06-17 00:30', 'Product Name': 'Walk dress', Quantity: 1, Amount: 5 }, 2).mapped
    // The mapper keeps the moment; stored rows are JSON, so the importer reads it back from text.
    assert.strictEqual(shopDayOf(importedSaleFields(JSON.parse(JSON.stringify(mapped))).saleDate, CAL), '2033-06-17')
  })
})
