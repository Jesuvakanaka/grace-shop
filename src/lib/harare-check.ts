// ZP-1125: `npm run harare:check`. Read only. Says which day the shop moved to Harare days (S), then recomputes every
// closed day under the old rule (UTC days) and the new one (shop-day.ts) and compares both with what was closed.
// Prints dates and totals only: no names, phone numbers or notes.
//   - A closed day before S has the same window under both rules by construction, so that comparison confirms the code
//     (it fails the check only if the code ever changes the rule for old days). It says nothing about the records.
//   - Every closed day, either side of S, is recomputed from today's records under the current rule and compared with
//     what was closed. A difference is reported and counted (for example a sale recorded after the day was drafted),
//     but it does not fail the check: it is about the records, not the switch.
import type { Prisma, PrismaClient } from '@prisma/client'
import { formatShopDay, shopDayHours, shopDayWindow, storedShopDay, UTC_DAYS } from './shop-day'
import { getShopCalendar } from './shop-day-db'

type Db = PrismaClient | Prisma.TransactionClient

export interface DayTotals { sales: number; cashSales: number; creditSales: number; expenses: number }

export interface HarareCheck {
  harareFrom: string | null
  closedBefore: number
  closedFrom: number
  /** Closed days before S whose totals change under the new rule (must be none). */
  changed: string[]
  /** Closed days (either side of S) whose recomputed totals differ from what was closed. */
  differ: string[]
  ok: boolean
  lines: string[]
}

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`
const same = (a: DayTotals, b: DayTotals) => a.sales === b.sales && Math.round(a.cashSales * 100) === Math.round(b.cashSales * 100)
  && Math.round(a.creditSales * 100) === Math.round(b.creditSales * 100) && Math.round(a.expenses * 100) === Math.round(b.expenses * 100)
const show = (t: DayTotals) => `${t.sales} sales, cash ${usd(t.cashSales)}, credit ${usd(t.creditSales)}, expenses ${usd(t.expenses)}`

async function totals(db: Db, w: { gte: Date; lt: Date }): Promise<DayTotals> {
  const s = await db.sale.aggregate({ where: { saleDate: w, status: { not: 'CANCELLED' } }, _count: { _all: true }, _sum: { cashAmount: true, creditAmount: true } })
  const e = await db.expense.aggregate({ where: { expenseDate: w }, _sum: { amount: true } })
  return { sales: s._count._all, cashSales: s._sum.cashAmount ?? 0, creditSales: s._sum.creditAmount ?? 0, expenses: e._sum.amount ?? 0 }
}

export async function harareCheck(db: Db): Promise<HarareCheck> {
  const cal = await getShopCalendar(db)
  const lines: string[] = []
  const S = cal.harareFrom
  lines.push(S
    ? `S = ${S}: the shop moved to Harare days on ${formatShopDay(S)}. Days before it stay on UTC days; ${S} itself is ${shopDayHours(S, cal)} hours long.`
    : 'No switch day is stored, so the shop stays on UTC days (days were already counted on or after the day it would have moved).')
  const closings = await db.dayClosing.findMany({
    where: { status: 'CLOSED' },
    select: { closingDate: true, totalCashSales: true, totalCreditSales: true, totalExpenses: true },
    orderBy: { closingDate: 'asc' },
  })
  const changed: string[] = []
  const differ: string[] = []
  let closedBefore = 0
  let closedFrom = 0
  for (const c of closings) {
    const day = storedShopDay(c.closingDate)
    const before = !S || day < S
    const oldRule = await totals(db, shopDayWindow(day, UTC_DAYS))
    const newRule = await totals(db, shopDayWindow(day, cal))
    const closed = { cashSales: c.totalCashSales, creditSales: c.totalCreditSales, expenses: c.totalExpenses }
    const closedMatches = Math.round(closed.cashSales * 100) === Math.round(newRule.cashSales * 100)
      && Math.round(closed.creditSales * 100) === Math.round(newRule.creditSales * 100) && Math.round(closed.expenses * 100) === Math.round(newRule.expenses * 100)
    const vsClosed = closedMatches ? 'matches what was closed' : `differs from what was closed (closed with cash ${usd(closed.cashSales)}, credit ${usd(closed.creditSales)}, expenses ${usd(closed.expenses)})`
    if (!closedMatches) differ.push(day)
    if (before) {
      closedBefore++
      if (!same(oldRule, newRule)) changed.push(day)
      const window = same(oldRule, newRule) ? 'same window as before' : `WINDOW CHANGED (UTC rule: ${show(oldRule)})`
      lines.push(`${day}  before S, ${shopDayHours(day, cal)}h  ${window}; ${vsClosed}: ${show(newRule)}`)
    } else {
      closedFrom++
      lines.push(`${day}  ${day === S ? 'S' : 'after S'}, ${shopDayHours(day, cal)}h  ${vsClosed}: ${show(newRule)}`)
    }
  }
  lines.push(`${closedBefore} closed day${closedBefore === 1 ? '' : 's'} before S: ${changed.length ? `${changed.length} would change window: ${changed.join(', ')}` : 'all unchanged'} (a day before S keeps its UTC window by the rule, so this line confirms the code, not the records).`)
  if (S) lines.push(`${closedFrom} closed day${closedFrom === 1 ? '' : 's'} from S on.`)
  const total = closedBefore + closedFrom
  lines.push(differ.length
    ? `${differ.length} of ${total} closed day${total === 1 ? '' : 's'} (either side of S) differ from what was closed, recomputed from today's records: ${differ.join(', ')}. Usually a record added or changed after the day was drafted; look at those days.`
    : `All ${total} closed day${total === 1 ? '' : 's'} (either side of S) match what was closed.`)
  return { harareFrom: S, closedBefore, closedFrom, changed, differ, ok: changed.length === 0, lines }
}
