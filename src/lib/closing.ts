import prisma from '@/lib/db'
import { lockLedger, requireOpenDay } from './ledger-write'
import { cents } from './ledger-validation'
import { WebsiteError } from './website/http'
import { ensureCashPositionForDay, openingForDay } from './cash-position'
import { fromCents, toCents } from './sales-ledger'
import type { Prisma } from '@prisma/client'
import { storedShopDay, shopDayDate, shopDayHours, shopDayNote } from '@/lib/shop-day'
import { dayRange, getShopCalendar } from '@/lib/shop-day-db'

/** The figures of shop day `day` (YYYY-MM-DD; ZP-1125): its sales and expenses are the ones inside its window. */
export async function getDayClosingSummary(day: string, db: Prisma.TransactionClient = prisma) {
  const targetDate = shopDayDate(day)
  const window = await dayRange(db, day)
  const cashPosition = await db.cashPosition.findUnique({ where: { cashDate: targetDate } })
  
  const openingCash = cashPosition?.openingCash ?? await openingForDay(db, targetDate)
  const sales = await db.sale.findMany({
    // ZP-1118: a cancelled sale counts nowhere.
    where: { saleDate: window, status: { not: 'CANCELLED' } },
    include: { items: true }
  })
  
  const expenses = await db.expense.findMany({
    where: { expenseDate: window }
  })

  let totalCashSales = 0
  let totalCreditSales = 0
  let totalItemsSold = 0
  for (const s of sales) {
    totalCashSales += s.cashAmount
    totalCreditSales += s.creditAmount
    for (const item of s.items) {
      totalItemsSold += item.quantity
    }
  }

  const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0)

  // Whole cents: adding many amounts leaves noise such as 0.8999999999999999.
  const usd = (amount: number) => fromCents(toCents(amount))
  return {
    closingDate: targetDate,
    openingCash: usd(openingCash),
    totalCashSales: usd(totalCashSales),
    totalCreditSales: usd(totalCreditSales),
    totalExpenses: usd(totalExpenses),
    debtorPaymentsReceived: usd(cashPosition?.debtorPaymentsReceived || 0),
    // ZP-1118: cash refunds paid out that day (already taken off the expected closing cash).
    refundsPaid: usd(cashPosition?.refundsPaid || 0),
    creditorPaymentsMade: usd(cashPosition?.creditorPaymentsMade || 0),
    expectedClosingCash: usd(cashPosition?.expectedClosingCash ?? openingCash),
    actualCountedCash: cashPosition?.actualCountedCash ?? null,
    totalItemsSold
  }
}

/** What the closing screen says about the day itself: its length, and a line when it is not 24 hours (the switch day). */
export async function dayFacts(day: string) {
  const cal = await getShopCalendar(prisma)
  return { day, hours: shopDayHours(day, cal), dayNote: shopDayNote(day, cal) }
}


type Summary = Awaited<ReturnType<typeof getDayClosingSummary>>

// The physical count is user input. Compare only the financial figures reviewed.
const figures = ['openingCash', 'totalCashSales', 'totalCreditSales', 'totalExpenses',
  'debtorPaymentsReceived', 'refundsPaid', 'creditorPaymentsMade', 'expectedClosingCash', 'totalItemsSold'] as const

export function reviewKey(summary: Summary) {
  return JSON.stringify([summary.closingDate, ...figures.map(key => Math.round(summary[key] * 100))])
}

/**
 * ZP-1686: the count saved with a draft when the expected cash has moved since (a sale or payment came in), else null.
 * That count was taken against other figures, so it must not be signed off without counting again.
 */
export function staleCount(draft: { actualCountedCash: number | null; expectedClosingCash: number } | null, summary: Summary): number | null {
  if (!draft || draft.actualCountedCash === null) return null
  return toCents(draft.expectedClosingCash) === toCents(summary.expectedClosingCash) ? null : draft.actualCountedCash
}

function checkReview(summary: Summary, reviewed?: string) {
  if (reviewed !== undefined && reviewKey(summary) !== reviewed) {
    throw new WebsiteError(409, 'Figures changed. Reload and review the day before signing off.')
  }
}

export async function createOrUpdateDayClosing(day: string, data: {
  actualCountedCash?: number | null
  stockNotes?: string
  signOffName?: string
  closingNotes?: string
  createdBy?: string
  reviewed?: string
}) {
  return prisma.$transaction(async tx => {
    await lockLedger(tx)
    await requireOpenDay(tx, day)
    await ensureCashPositionForDay(tx, day, data.createdBy)
    const summary = await getDayClosingSummary(day, tx)
    checkReview(summary, data.reviewed)
    const where = { closingDate: summary.closingDate }
    const previous = await tx.dayClosing.findUnique({ where })
    const count = data.actualCountedCash === undefined
      ? (previous ? previous.actualCountedCash : summary.actualCountedCash)
      : data.actualCountedCash
    const fields = {
      ...summary,
      actualCountedCash: count,
      cashVariance: count === null ? null : (cents(count, 'Cash count') - Math.round(summary.expectedClosingCash * 100)) / 100,
      stockNotes: data.stockNotes,
      signOffName: data.signOffName,
      closingNotes: data.closingNotes,
    }
    return tx.dayClosing.upsert({ where, create: { ...fields, createdBy: data.createdBy }, update: fields })
  })
}

export async function closeDayClosing(id: number, signOffName: string, actualCountedCash: number, closedBy?: string, revision?: string) {
  const counted = cents(actualCountedCash, 'Cash count')
  if (typeof signOffName !== 'string' || !signOffName.trim()) throw new WebsiteError(400, 'Enter a sign-off name.')
  return prisma.$transaction(async tx => {
    await lockLedger(tx)
    const closing = await tx.dayClosing.findUnique({ where: { id } })
    if (!closing) throw new WebsiteError(404, 'Closing not found')
    if (closing.status !== 'DRAFT' || (revision !== undefined && revision !== closing.updatedAt.toISOString())) {
      throw new WebsiteError(409, 'Closing already signed or changed. Reload the day.')
    }
    const day = storedShopDay(closing.closingDate)
    const pos = await ensureCashPositionForDay(tx, day, closedBy)
    const summary = await getDayClosingSummary(day, tx)
    checkReview(summary, reviewKey(closing))
    const cashVariance = (counted - Math.round(summary.expectedClosingCash * 100)) / 100
    await tx.cashPosition.update({ where: { id: pos.id }, data: { actualCountedCash, variance: cashVariance } })
    return tx.dayClosing.update({
      where: { id },
      data: { ...summary, signOffName: signOffName.trim(), actualCountedCash, cashVariance, status: 'CLOSED', closedBy }
    })
  })
}

export async function getDayClosing(day: string) {
  return prisma.dayClosing.findUnique({
    where: { closingDate: shopDayDate(day) }
  })
}

export async function canEditClosing(id: number) {
  const closing = await prisma.dayClosing.findUnique({ where: { id } })
  return closing?.status === 'DRAFT'
}
