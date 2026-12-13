import prisma from '@/lib/db'
import { ensureCashPositionForDay } from '@/lib/cash-position'
import { lockLedger, requireOpenDay } from './ledger-write'
import { cents } from './ledger-validation'
import { WebsiteError } from './website/http'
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

export async function updateCashFields(day: string, fields: Record<string, unknown>) {
  const changes: Partial<Record<typeof EDITABLE_CASH_FIELDS[number], number>> & { notes?: string } = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'notes' && typeof value === 'string') {
      changes.notes = value
    } else if (EDITABLE_CASH_FIELDS.some(field => field === key)) {
      changes[key as typeof EDITABLE_CASH_FIELDS[number]] = cents(value, key) / 100
    } else {
      throw new WebsiteError(400, `${key} cannot be edited here: it comes from its own records.`)
    }
  }
  return prisma.$transaction(async tx => {
    await lockLedger(tx)
    await requireOpenDay(tx, day)
    const pos = { ...await ensureCashPositionForDay(tx, day), ...changes }
    const expectedClosingCash = pos.openingCash + pos.cashSales + pos.debtorPaymentsReceived
      + pos.otherCashIn - pos.expensesPaid - pos.creditorPaymentsMade - pos.refundsPaid
    const variance = pos.actualCountedCash === null ? null : Math.round((pos.actualCountedCash - expectedClosingCash) * 100) / 100
    return tx.cashPosition.update({ where: { id: pos.id }, data: { ...changes, expectedClosingCash, variance } })
  })
}

export async function updateCashPosition(day: string, field: string, amount: number) {
  return updateCashFields(day, { [field]: amount })
}

export async function recalculateCashPosition(day: string) {
  return updateCashFields(day, {})
}

export async function setActualCash(day: string, amount: number) {
  return updateCashPosition(day, 'actualCountedCash', amount)
}

/** Today's cash position: today is the server's shop day (ZP-1125), never the browser's. */
export async function getTodayCashPosition(now: Date = new Date()) {
  return getOrCreateCashPosition(await shopToday(prisma, now))
}
