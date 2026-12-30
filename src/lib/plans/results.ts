// ZP-1678, ZP-1560: how one business is doing, for the review of the first customer. Server only; reads and changes nothing. Counts,
// days and amounts only: never a customer, a product, a phone number or anybody's words.
import type { PrismaClient } from '@prisma/client'
import { addShopDays, shopDayDate } from '@/lib/shop-day'
import { CREDITS_PER_USD } from '@/lib/studio/prices'
import { reconcile } from './reconcile'
import { planDay } from './service'

const HOUR = 3600_000
/** Visits are kept one by one for 90 days; older ones cannot be told apart by website any more. */
export const MOST_DAYS = 90
/** `asked`: taps on a WhatsApp link. What the shop really received is known only to the shop. */
export interface Seen { visits: number; asked: number }
export interface WebsiteResult {
  id: string
  /** Null: it has none yet. Only offers that still exist are known. */
  hoursToFirstProduct: number | null
  hoursToOpen: number | null
  opened: Date | null
  products: number
  last: Seen
  /** The 24 hours after it opened; null while it is private, or when that is too long ago to know. */
  firstDay: (Seen & { over: boolean }) | null
}
export interface Results {
  from: string
  to: string
  websites: WebsiteResult[]
  studio: { started: number; accepted: number; thrownAway: number; open: number; costUsd: number; estimatedUsd: number; costPerAcceptedUsd: number | null; creditsUsd: number }
  help: { asked: number; visits: number; changes: number }
  money: { paidUsd: number; returnedUsd: number; waitingUsd: number; wrong: number; look: number }
  databaseMb: number
}

export async function readResults(db: PrismaClient, days: number, now = new Date()): Promise<Results> {
  if (!Number.isInteger(days) || days < 1 || days > MOST_DAYS) throw new Error(`Choose 1 to ${MOST_DAYS} days.`)
  const to = planDay(now), from = addShopDays(to, 1 - days)
  const hours = (a: Date, b: Date) => Math.max(0, Math.round(((b.getTime() - a.getTime()) / HOUR) * 10) / 10)
  const sites = await db.website.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
  const seen = async (websiteId: string, when: object): Promise<Seen> => {
    const count = (type: string) => db.analyticsEvent.count({ where: { ...when, type, websiteId } })
    return { visits: await count('visit_start'), asked: await count('whatsapp_enquire') }
  }
  const websites: WebsiteResult[] = []
  for (const w of sites) {
    const first = w.wholeCatalogue
      ? (await db.product.aggregate({ where: { publishedAt: { not: null } }, _min: { publishedAt: true } }))._min.publishedAt
      : (await db.websiteOffer.aggregate({ where: { websiteId: w.id }, _min: { createdAt: true } }))._min.createdAt
    const opened = w.openedAt, end = opened && new Date(opened.getTime() + 24 * HOUR)
    const known = opened !== null && opened.getTime() > now.getTime() - MOST_DAYS * 24 * HOUR
    websites.push({
      id: w.id,
      hoursToFirstProduct: first && hours(w.createdAt, first),
      hoursToOpen: opened && hours(w.createdAt, opened),
      opened,
      products: await db.product.count({ where: { published: true, ...(w.wholeCatalogue ? {} : { websiteOffers: { some: { websiteId: w.id, live: true } } }) } }),
      last: await seen(w.id, { day: { gte: shopDayDate(from), lte: shopDayDate(to) } }),
      firstDay: known ? { ...(await seen(w.id, { occurredAt: { gte: opened, lt: end! } })), over: end! <= now } : null,
    })
  }

  // The Studio since the beginning: a product that was started and thrown away has cost money too.
  const cost = await db.studioAttempt.aggregate({ _sum: { costMicroUsd: true } })
  const estimated = await db.studioAttempt.aggregate({ where: { estimated: true }, _sum: { costMicroUsd: true } })
  const tried = (await db.studioAttempt.findMany({ distinct: ['draftId'], select: { draftId: true } })).map((t) => t.draftId)
  const drafts = await db.captureDraft.groupBy({ by: ['status'], where: { id: { in: tried } }, _count: true })
  const count = (status: string) => drafts.find((d) => d.status === status)?._count ?? 0
  const gone = tried.length - drafts.reduce((n, d) => n + d._count, 0)
  const accepted = count('APPROVED'), thrownAway = count('REJECTED') + gone, costUsd = (cost._sum.costMicroUsd ?? 0) / 1e6

  const money = await reconcile(db, now.getTime())
  const [{ bytes }] = await db.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`
  return {
    from, to, websites,
    studio: {
      started: tried.length, accepted, thrownAway, open: tried.length - accepted - thrownAway, costUsd,
      estimatedUsd: (estimated._sum.costMicroUsd ?? 0) / 1e6, costPerAcceptedUsd: accepted ? costUsd / accepted : null, creditsUsd: money.credits.used / CREDITS_PER_USD,
    },
    help: { asked: await db.supportAccess.count(), visits: await db.supportVisit.count(), changes: await db.supportChange.count() },
    money: { paidUsd: money.paid / 100, returnedUsd: money.returned / 100, waitingUsd: money.waiting / 100, wrong: money.wrong.length, look: money.look.length },
    databaseMb: Math.round(Number(bytes) / 1024 / 1024),
  }
}
