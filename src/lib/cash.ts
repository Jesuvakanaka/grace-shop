import prisma from '@/lib/db'
import { ensureCashPositionForDay } from '@/lib/cash-position'
import { shopDayDate } from '@/lib/shop-day'
import { shopToday } from '@/lib/shop-day-db'

/** The cash position of shop day `day` (YYYY-MM-DD), created if needed. */
export async function getOrCreateCashPosition(day: string) {
  return ensureCashPositionForDay(prisma, day)
}

/**
 * ZP-1118: the figures a person types on the cash screen. Everything else (cash sales, debtor and creditor payments,
 * expenses, refunds paid) is written by its own record and must not be overwritten here.
 */
export const EDITABLE_CASH_FIELDS = ['openingCash', 'otherCashIn', 'actualCountedCash'] as const

export async function updateCashPosition(day: string, field: string, amount: number) {
  if (!(EDITABLE_CASH_FIELDS as readonly string[]).includes(field)) throw new Error(`${field} cannot be edited here: it comes from its own records.`)
  const pos = await getOrCreateCashPosition(day)
  const data: any = { [field]: amount }
  
  await prisma.cashPosition.update({
    where: { id: pos.id },
    data
  })
  
  return recalculateCashPosition(day)
}

export async function recalculateCashPosition(day: string) {
  const pos = await prisma.cashPosition.findUnique({ where: { cashDate: shopDayDate(day) } })
  if (!pos) throw new Error('Cash position not found')

  // ZP-1118: cash refunds paid out that day leave the till too.
  const expectedClosingCash = pos.openingCash + pos.cashSales + pos.debtorPaymentsReceived + pos.otherCashIn - pos.expensesPaid - pos.creditorPaymentsMade - pos.refundsPaid
  const variance = pos.actualCountedCash !== null ? pos.actualCountedCash - expectedClosingCash : null

  return prisma.cashPosition.update({
    where: { id: pos.id },
    data: { expectedClosingCash, variance }
  })
}

export async function setActualCash(day: string, amount: number) {
  const pos = await getOrCreateCashPosition(day)
  await prisma.cashPosition.update({
    where: { id: pos.id },
    data: { actualCountedCash: amount }
  })
  return recalculateCashPosition(day)
}

/** Today's cash position: today is the server's shop day (ZP-1125), never the browser's. */
export async function getTodayCashPosition(now: Date = new Date()) {
  return getOrCreateCashPosition(await shopToday(prisma, now))
}
