import type { Prisma, PrismaClient } from '@prisma/client'
import { shopDayDate } from './shop-day'
import { dayOf } from './shop-day-db'

type Db = PrismaClient | Prisma.TransactionClient

/**
 * Get the cash position row for `date`'s day, creating it if it does not exist yet.
 *
 * Safe under concurrency: the row is inserted with INSERT ... ON CONFLICT DO NOTHING
 * (createMany + skipDuplicates), so when several writers open the same new day at
 * once exactly one row is created and nobody hits the cashDate unique constraint.
 * Works with the plain client or inside an interactive transaction (a P2002 there
 * would abort the whole transaction, which is why we avoid catching it).
 *
 * The opening cash of a new day is the previous day's counted cash, falling back
 * to its expected closing cash, else 0.
 *
 * ZP-1125: `at` is the moment of the money (a sale, a payment, a refund). Its shop day (dayOf) picks the row.
 */
export async function ensureCashPosition(db: Db, at: Date, createdBy?: string) {
  return ensureCashPositionForDay(db, await dayOf(db, at), createdBy)
}

/** The cash position row of shop day `day` (YYYY-MM-DD), created if it does not exist yet. */
export async function ensureCashPositionForDay(db: Db, day: string, createdBy?: string) {
  const cashDate = shopDayDate(day)
  const existing = await db.cashPosition.findUnique({ where: { cashDate } })
  if (existing) return existing

  const openingCash = await openingForDay(db, cashDate)
  await db.cashPosition.createMany({
    data: [{ cashDate, openingCash, expectedClosingCash: openingCash, createdBy }],
    skipDuplicates: true
  })
  return db.cashPosition.findUniqueOrThrow({ where: { cashDate } })
}

// A read-only preview must carry forward the same opening as the first posting.
export async function openingForDay(db: Db, cashDate: Date) {
  const prev = await db.cashPosition.findFirst({
    where: { cashDate: { lt: cashDate } },
    orderBy: { cashDate: 'desc' },
  })
  return prev?.actualCountedCash ?? prev?.expectedClosingCash ?? 0
}
