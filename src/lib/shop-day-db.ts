// ZP-1125: the shop's day on the server. Reads the switch day S once (it never changes) and answers with the rules in
// shop-day.ts. Every money path (sales, refunds, debtor and creditor payments, expenses, stock, cash positions, day
// closing, dashboard, importer, the sales ledger and the marketing sales report) asks here, and nowhere else.
import type { Prisma, PrismaClient } from '@prisma/client'
import { businessScope } from './business-context'
import { shopDayDate, shopDayOf, shopDayWindow, shopDaysWindow, storedShopDay, UTC_DAYS, type ShopCalendar } from './shop-day'

type Db = PrismaClient | Prisma.TransactionClient

const cached = new Map<string, ShopCalendar>() // one per business (ZP-975)
let override: ShopCalendar | null = null

/**
 * The switch day stored by the migration. Read once per process and business: the row is written once and the database refuses
 * any change to it. With no row (the migration found days already counted on or after S) the shop stays on UTC days.
 */
export async function getShopCalendar(db: Db): Promise<ShopCalendar> {
  if (override) return override
  const scope = businessScope()
  const known = cached.get(scope)
  if (known) return known
  try {
    const row = await db.businessCalendar.findUnique({ where: { id: 1 }, select: { harareDaysFrom: true } })
    const calendar = Object.freeze({ harareFrom: row ? storedShopDay(row.harareDaysFrom) : null })
    cached.set(scope, calendar)
    return calendar
  } catch (err) {
    // The table is not there yet (a database before this migration): the old UTC days, read again next time.
    if ((err as { code?: string })?.code === 'P2021') return UTC_DAYS
    throw err
  }
}

/** Tests only: answer with this calendar instead of the stored one (null puts the stored one back). */
export function setShopCalendarForTests(cal: ShopCalendar | null) {
  if (process.env.GRACE_ENV !== 'test' && process.env.NODE_ENV !== 'test') throw new Error('Only tests may change the shop calendar.')
  override = cal
}

/** The shop day of an instant. */
export async function dayOf(db: Db, t: Date): Promise<string> {
  return shopDayOf(t, await getShopCalendar(db))
}

/** Today's shop day on the server. */
export async function shopToday(db: Db, now: Date = new Date()): Promise<string> {
  return dayOf(db, now)
}

/** The instants of a day, for a where clause: { gte, lt }. */
export async function dayRange(db: Db, key: string): Promise<{ gte: Date; lt: Date }> {
  return shopDayWindow(key, await getShopCalendar(db))
}

/** The instants of the days from..to (inclusive). */
export async function daysRange(db: Db, from: string, to: string): Promise<{ gte: Date; lt: Date }> {
  return shopDaysWindow(from, to, await getShopCalendar(db))
}

/** The stored date (cashDate, closingDate) of the day an instant belongs to. */
export async function dayDateOf(db: Db, t: Date): Promise<Date> {
  return shopDayDate(await dayOf(db, t))
}
