import { lockLedger } from '@/lib/ledger-write'
import type { Prisma, PrismaClient } from '@prisma/client'
import prisma from '@/lib/db'
import { ensureCashPosition } from '@/lib/cash-position'
import { formatShopDay, shopDayDate } from '@/lib/shop-day'
import { dayOf, dayRange, shopToday } from '@/lib/shop-day-db'

type Db = PrismaClient | Prisma.TransactionClient

/** An expense refused because its shop day is already closed (cash or not: both change that day's expense total). */
export class ClosedDayError extends Error {
  constructor(public readonly day: string, message: string) {
    super(message)
  }
}

/** The shop day of `at` when that day is already closed, else null. */
export async function closedDayOf(db: Db, at: Date): Promise<string | null> {
  const day = await dayOf(db, at)
  const closing = await db.dayClosing.findUnique({ where: { closingDate: shopDayDate(day) }, select: { status: true } })
  return closing?.status === 'CLOSED' ? day : null
}

/**
 * The plain line for an expense on a closed day, saying only what the owner can do from where they are:
 *   - today (the Daily Log always records now, so this is its only case): record it tomorrow with the real date;
 *   - another day, by hand through the API: the fact only;
 *   - an imported row: the fact, and that the row was left out.
 */
export function closedDayExpenseMessage(day: string, how: 'today' | 'other' | 'import'): string {
  if (how === 'today') return `Today (${formatShopDay(day)}) is already closed, so no expense can be added to it. Record it tomorrow and note the real date.`
  if (how === 'import') return `${day} is already closed, so its expenses cannot change. This row was left out.`
  return `${formatShopDay(day)} is already closed, so its expenses cannot change.`
}

export async function createExpense(data: {
  expenseDate: Date
  category: string
  description: string
  amount: number
  paymentMethod?: string
  paidTo?: string
  notes?: string
  createdBy?: string
}) {
  if (data.amount <= 0) throw new Error('Amount must be positive')
  if (!data.description) throw new Error('Description is required')

  return prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    // A closed day's figures are final: no expense may be added to it, cash or not.
    const closed = await closedDayOf(tx, data.expenseDate)
    if (closed) throw new ClosedDayError(closed, closedDayExpenseMessage(closed, closed === (await shopToday(tx)) ? 'today' : 'other'))
    // Explicit columns only: never spread caller data into Prisma (mass assignment).
    const expense = await tx.expense.create({
      data: {
        expenseDate: data.expenseDate,
        category: data.category,
        description: data.description,
        amount: data.amount,
        paymentMethod: data.paymentMethod || 'CASH',
        paidTo: data.paidTo,
        notes: data.notes,
        createdBy: data.createdBy,
      },
    })

    if ((data.paymentMethod || 'CASH') === 'CASH') {
      const cashPosition = await ensureCashPosition(tx, data.expenseDate, data.createdBy)
      await tx.cashPosition.update({
        where: { id: cashPosition.id },
        data: {
          expensesPaid: { increment: data.amount },
          expectedClosingCash: { decrement: data.amount }
        }
      })
    }
    return expense
  })
}

/** The expenses of one shop day (YYYY-MM-DD; ZP-1125), or all expenses. */
export async function getExpenses(day?: string) {
  let where = {}
  if (day) {
    where = { expenseDate: await dayRange(prisma, day) }
  }
  return prisma.expense.findMany({ where, orderBy: { expenseDate: 'desc' } })
}

export function getExpenseCategories() {
  return ['Transport', 'Food', 'Utilities', 'Rent', 'Supplies', 'Salary', 'Communication', 'Maintenance', 'Other']
}

export async function getTodayExpenses() {
  return getExpenses(await shopToday(prisma))
}
