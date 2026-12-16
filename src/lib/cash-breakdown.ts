import db from './db'
import { shopDayDate } from './shop-day'
import { dayRange } from './shop-day-db'
import { fromCents, toCents } from './sales-ledger'

export async function cashBreakdown(day: string) {
  const window = await dayRange(db, day)
  const [till, voids] = await Promise.all([
    db.cashPosition.findUnique({ where: { cashDate: shopDayDate(day) } }),
    db.saleRefund.aggregate({ where: { method: 'CASH', voidedAt: window }, _sum: { amount: true } }),
  ])
  const restored = toCents(voids._sum.amount ?? 0)
  return {
    cashExpenses: till?.expensesPaid ?? 0,
    otherCashIn: till?.otherCashIn ?? 0,
    refundOut: fromCents(toCents(till?.refundsPaid ?? 0) + restored),
    refundRestored: fromCents(restored),
  }
}
