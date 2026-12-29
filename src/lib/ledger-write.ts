import type { Prisma } from '@prisma/client'
import { dayOf, shopToday } from './shop-day-db'
import { closedDayMessage, shopDayDate } from './shop-day'
import { WebsiteError } from './website/http'

// One till per deployment. Acquire before reading balances, including on days
// without a cash row. PostgreSQL releases this on commit or rollback. Under
// READ COMMITTED the next statement sees the previous writer's committed state.
export async function lockLedger(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1146, 478)`
}

export async function requireOpenDay(tx: Prisma.TransactionClient, at: Date | string) {
  const day = typeof at === 'string' ? at : await dayOf(tx, at)
  const closing = await tx.dayClosing.findUnique({ where: { closingDate: shopDayDate(day) } })
  if (closing?.status === 'CLOSED') {
    throw new WebsiteError(409, closedDayMessage(day, day === await shopToday(tx)))
  }
}
