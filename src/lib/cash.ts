import prisma from '@/lib/db'
import { ensureCashPositionForDay } from '@/lib/cash-position'
import { lockLedger, requireOpenDay } from './ledger-write'
import { cents } from './ledger-validation'
import { WebsiteError } from './website/http'
import { shopToday } from '@/lib/shop-day-db'
import { fromCents, toCents } from './sales-ledger'

const MONEY = ['openingCash', 'cashSales', 'debtorPaymentsReceived', 'otherCashIn', 'refundsPaid', 'expensesPaid',
  'creditorPaymentsMade', 'expectedClosingCash'] as const

/**
 * ZP-1687: a till as every screen shows it. Sales, expenses and payments move the expected cash after a count, so the
 * variance is always worked out here (counted minus expected) and the stored one is never shown. In whole cents.
 */
export function tillFigures<T extends Record<typeof MONEY[number], number> & { actualCountedCash: number | null }>(pos: T) {
  const money = Object.fromEntries(MONEY.map(key => [key, fromCents(toCents(pos[key]))])) as Record<typeof MONEY[number], number>
  const variance = pos.actualCountedCash === null ? null : fromCents(toCents(pos.actualCountedCash) - toCents(money.expectedClosingCash))
  return { ...pos, ...money, variance }
}

/** The cash position of shop day `day` (YYYY-MM-DD), created if needed. */
export async function getOrCreateCashPosition(day: string) {
  return tillFigures(await ensureCashPositionForDay(prisma, day))
}

/**
 * ZP-1118: the figures a person types on the cash screen. Everything else (cash sales, debtor and creditor payments,
 * expenses, refunds paid) is written by its own record and must not be overwritten here.
 */
export const EDITABLE_CASH_FIELDS = ['openingCash', 'otherCashIn', 'actualCountedCash'] as const

export async function updateCashFields(day: string, fields: Record<string, unknown>) {
  const changes: Partial<Record<Exclude<typeof EDITABLE_CASH_FIELDS[number], 'actualCountedCash'>, number>> & { actualCountedCash?: number | null; notes?: string } = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'notes' && typeof value === 'string') {
      changes.notes = value
    } else if (key === 'actualCountedCash' && value === null) {
      // ZP-1689: back to "not counted", which is not the same as counting zero.
      changes.actualCountedCash = null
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
    const till = tillFigures({ ...pos, expectedClosingCash: pos.openingCash + pos.cashSales + pos.debtorPaymentsReceived
      + pos.otherCashIn - pos.expensesPaid - pos.creditorPaymentsMade - pos.refundsPaid })
    return tillFigures(await tx.cashPosition.update({
      where: { id: pos.id }, data: { ...changes, expectedClosingCash: till.expectedClosingCash, variance: till.variance },
    }))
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
