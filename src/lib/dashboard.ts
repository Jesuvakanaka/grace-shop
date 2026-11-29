import prisma from '@/lib/db'
import { getTodayCashPosition } from './cash'
import { dayRange, shopToday } from './shop-day-db'

/** ZP-1125: "today" is the server's shop day (`now` only for tests). */
export async function getDashboardData(now: Date = new Date()) {
  const products = await prisma.product.findMany()
  
  let totalStockQuantity = 0
  let totalStockCostUsd = 0
  let totalPotentialSalesUsd = 0
  const lowStockItems = []

  for (const p of products) {
    totalStockQuantity += p.currentQuantity
    totalStockCostUsd += (p.currentQuantity * p.unitCostUsd)
    totalPotentialSalesUsd += (p.currentQuantity * p.sellingPriceUsd)
    if (p.currentQuantity <= 5) {
      lowStockItems.push(p)
    }
  }

  const today = await shopToday(prisma, now)
  const window = await dayRange(prisma, today)

  const todaySalesRecords = await prisma.sale.findMany({
    // ZP-1118: a cancelled sale counts nowhere.
    where: { saleDate: window, status: { not: 'CANCELLED' } }
  })
  const todaySales = todaySalesRecords.reduce((sum, s) => sum + s.totalAmount, 0)
  const todayCreditSales = todaySalesRecords.reduce((sum, s) => sum + s.creditAmount, 0)

  const todayExpenseRecords = await prisma.expense.findMany({
    where: { expenseDate: window }
  })
  const todayExpenses = todayExpenseRecords.reduce((sum, e) => sum + e.amount, 0)

  const todayCashPosition = await getTodayCashPosition(now)

  const debtors = await prisma.debtor.findMany()
  const totalDebtorsOutstanding = debtors.reduce((sum, d) => sum + d.outstandingBalance, 0)

  const creditors = await prisma.creditor.findMany()
  const totalCreditorsOutstanding = creditors.reduce((sum, c) => sum + c.outstandingBalance, 0)

  const estimatedGrossProfit = totalPotentialSalesUsd - totalStockCostUsd

  return {
    /** The shop day these "today" figures are for (YYYY-MM-DD). */
    today,
    totalStockQty: totalStockQuantity,
    totalStockValue: totalStockCostUsd,
    totalPotentialSales: totalPotentialSalesUsd,
    todaySales,
    todayExpenses,
    expectedCash: todayCashPosition.expectedClosingCash,
    cashVariance: todayCashPosition.variance || 0,
    creditOutstanding: totalDebtorsOutstanding,
    creditorsOutstanding: totalCreditorsOutstanding,
    estimatedGrossProfit,
    lowStockItems,
    todayCreditSales,
    // ZP-1118: cash paid back to customers today.
    todayRefunds: todayCashPosition.refundsPaid ?? 0
  }
}
