// ZP-1676: the periods of a website that bills have paid for and whose money stayed. Server only. Apart, because both the plans
// and the bills need them.
import type { Prisma, PrismaClient } from '@prisma/client'
import { addShopDays, HARARE_OFFSET_MS } from '@/lib/shop-day'
import { daysFrom, type BillLine, type Granted, type PaidPeriod } from './bill'

/** In order of their days. While `onOpening` is true the website is still private and its days have not begun. */
export async function paidPeriods(db: PrismaClient | Prisma.TransactionClient, service: string): Promise<PaidPeriod[]> {
  const rows = await db.vyraBill.findMany({ where: { entries: { some: { kind: 'PAID' }, none: { kind: 'RETURNED' } } }, orderBy: { id: 'asc' }, select: { lines: true, entries: { where: { kind: 'PAID' }, select: { granted: true } } } })
  const all = rows.flatMap((b) => {
    const granted = b.entries[0].granted as unknown as Granted[]
    return (b.lines as unknown as BillLine[]).flatMap((l, i): PaidPeriod[] => {
      const g = granted[i]
      return l.kind === 'period' && l.service === service && 'service' in g ? [{ from: g.from, to: g.to, months: l.months, second: l.second, onOpening: !!g.onOpening }] : []
    })
  }).sort((a, b) => (a.from < b.from ? -1 : 1))
  const first = all.find((p) => p.onOpening)
  if (!first) return all
  const site = await db.website.findUnique({ where: { id: service.slice('website:'.length) }, select: { openedAt: true } })
  if (!site?.openedAt) return all
  const late = Math.max(0, daysFrom(first.from, new Date(site.openedAt.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10)))
  return all.map((p) => (p.onOpening ? { ...p, from: addShopDays(p.from, late), to: addShopDays(p.to, late), onOpening: false } : p))
}
