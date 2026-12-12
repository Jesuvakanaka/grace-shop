import prisma from '@/lib/db'
import { Prisma } from '@prisma/client'
import { shopDayDate, shopDayHours, shopDayNote } from '@/lib/shop-day'
import { dayRange, getShopCalendar } from '@/lib/shop-day-db'

/** The figures of shop day `day` (YYYY-MM-DD; ZP-1125): its sales and expenses are the ones inside its window. */
export async function getDayClosingSummary(day: string) {
  const targetDate = shopDayDate(day)
  const window = await dayRange(prisma, day)
  const cashPosition = await prisma.cashPosition.findUnique({ where: { cashDate: targetDate } })
  
  const sales = await prisma.sale.findMany({
    // ZP-1118: a cancelled sale counts nowhere.
    where: { saleDate: window, status: { not: 'CANCELLED' } },
    include: { items: true }
  })
  
  const expenses = await prisma.expense.findMany({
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

  let totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0)

  return {
    closingDate: targetDate,
    openingCash: cashPosition?.openingCash || 0,
    totalCashSales,
    totalCreditSales,
    totalExpenses,
    debtorPaymentsReceived: cashPosition?.debtorPaymentsReceived || 0,
    // ZP-1118: cash refunds paid out that day (already taken off the expected closing cash).
    refundsPaid: cashPosition?.refundsPaid || 0,
    creditorPaymentsMade: cashPosition?.creditorPaymentsMade || 0,
    expectedClosingCash: cashPosition?.expectedClosingCash || 0,
    actualCountedCash: cashPosition?.actualCountedCash || null,
    totalItemsSold
  }
}

/** What the closing screen says about the day itself: its length, and a line when it is not 24 hours (the switch day). */
export async function dayFacts(day: string) {
  const cal = await getShopCalendar(prisma)
  return { day, hours: shopDayHours(day, cal), dayNote: shopDayNote(day, cal) }
}

export async function createOrUpdateDayClosing(day: string, data: {
  actualCountedCash?: number
  stockNotes?: string
  signOffName?: string
  closingNotes?: string
  createdBy?: string
}) {
  const summary = await getDayClosingSummary(day)
  const targetDate = shopDayDate(day)
  
  let closing = await prisma.dayClosing.findUnique({ where: { closingDate: targetDate } })
  
  const updateData = {
    ...summary,
    actualCountedCash: data.actualCountedCash ?? closing?.actualCountedCash,
    cashVariance: data.actualCountedCash !== undefined ? data.actualCountedCash - summary.expectedClosingCash : null,
    stockNotes: data.stockNotes ?? closing?.stockNotes,
    signOffName: data.signOffName ?? closing?.signOffName,
    closingNotes: data.closingNotes ?? closing?.closingNotes,
    status: 'DRAFT',
  }

  if (closing) {
    if (closing.status === 'CLOSED') throw new Error('Day is already closed')
    return prisma.dayClosing.update({
      where: { id: closing.id },
      data: updateData
    })
  } else {
    try {
      return await prisma.dayClosing.create({
        data: {
          ...updateData,
          createdBy: data.createdBy
        }
      })
    } catch (err) {
      // Another request created this day's closing between our read and create
      // (closingDate is unique). Re-run once: the row now exists, so it takes the
      // update path (including the "already closed" check).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return createOrUpdateDayClosing(day, data)
      }
      throw err
    }
  }
}

export async function closeDayClosing(id: number, signOffName: string, actualCountedCash: number, closedBy?: string) {
  const closing = await prisma.dayClosing.findUnique({ where: { id } })
  if (!closing) throw new Error('Closing not found')
  if (closing.status === 'CLOSED') throw new Error('Already closed')

  const cashVariance = actualCountedCash - closing.expectedClosingCash

  // Update cash position
  const cashPos = await prisma.cashPosition.findUnique({ where: { cashDate: closing.closingDate } })
  if (cashPos) {
    await prisma.cashPosition.update({
      where: { id: cashPos.id },
      data: { actualCountedCash, variance: cashVariance }
    })
  }

  return prisma.dayClosing.update({
    where: { id },
    data: {
      signOffName,
      actualCountedCash,
      cashVariance,
      status: 'CLOSED',
      closedBy
    }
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
