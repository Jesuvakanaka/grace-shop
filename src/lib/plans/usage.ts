// ZP-991: what a plan allows, checked on the server where something is added. Nothing on show is ever hidden, nobody is put
// out and nothing is charged because a plan is full: only one more is refused, with words that say what to do. Storage and
// visits are only counted. Works only for a business with websites on a server with several; anywhere else it allows all.
import type { Prisma, PrismaClient } from '@prisma/client'
import type { Design } from '@/lib/brand'
import { currentBusiness, type Website } from '@/lib/business-context'
import { shopDayDate } from '@/lib/shop-day'
import { storageBytes } from '@/lib/storage/size'
import { WebsiteError } from '@/lib/website/error'
import { readWebsites } from '@/lib/websites/store'
import { planDay, readPlans } from './service'
import { websiteService } from './stages'
import { limitsOf, tierOf, tierOn, type Limits, type Use } from './tiers'

type Db = PrismaClient | Prisma.TransactionClient
const LOCK = 991

async function limitsByWebsite(db: Db): Promise<{ website: Website; limits: Limits }[]> {
  const hosts = currentBusiness()?.websites
  if (!hosts) return []
  const [websites, plans] = [await readWebsites(db, hosts), await readPlans(db)]
  const today = planDay(), none = { tier: null, nextTier: null, nextFrom: null, trial: false }
  return websites.map((website) => ({ website, limits: limitsOf(plans.get(websiteService(website.id)) ?? none, today) }))
}
const onShow = (w: Website): Prisma.ProductWhereInput => ({ published: true, ...(w.wholeCatalogue ? {} : { websiteOffers: { some: { websiteId: w.id, live: true } } }) })
export const productsOn = (db: Db, w: Website): Promise<number> => db.product.count({ where: onShow(w) })

async function needPlace(db: Db, productId: number, where: (w: Website) => boolean | Promise<boolean>): Promise<void> {
  for (const { website: w, limits } of await limitsByWebsite(db)) {
    if (limits.products === null || !(await where(w))) continue
    if (await db.product.count({ where: { AND: [{ id: productId }, onShow(w)] } })) continue // there already
    // One at a time, so two people adding the last one do not both succeed.
    await db.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::int, 1)`
    const used = await productsOn(db, w)
    if (used >= limits.products) {
      const message = `${w.name} already shows ${used} products, and its plan has room for ${limits.products}. Take one off this website first, or ask Vyra for a bigger plan. You can still save the product without showing it there.`
      throw new WebsiteError(409, message, { fieldErrors: { websiteIds: message }, planFull: true })
    }
  }
}
const chosenFor = async (db: Db, websiteId: string, productId: number) => !!(await db.websiteOffer.findUnique({ where: { websiteId_productId: { websiteId, productId } }, select: { live: true } }))?.live
/** Before a website begins to show a product. One chosen for it before but hidden is looked at when it is published again. */
export const needPlaceOn = (db: Db, websiteId: string, productId: number) => needPlace(db, productId, async (w) => w.id === websiteId && !w.wholeCatalogue && !(await chosenFor(db, w.id, productId)))
/** Before a product is published: every website that will show it then. */
export const needPlaceToPublish = (db: Db, productId: number) =>
  needPlace(db, productId, async (w) => w.wholeCatalogue || (await chosenFor(db, w.id, productId)))

/** The designs in the plan of one website, for its settings. */
export const designsFor = async (db: Db, websiteId: string): Promise<Design[]> => (await limitsByWebsite(db)).find((x) => x.website.id === websiteId)?.limits.designs.slice() ?? []
/** A design the website has already stays, also on a smaller plan. */
export async function needDesign(db: Db, websiteId: string, design: Design): Promise<void> {
  const here = (await limitsByWebsite(db)).find((x) => x.website.id === websiteId)
  if (!here || here.website.design === design || here.limits.designs.includes(design)) return
  const message = 'This design is not part of the plan of this website. Choose another, or ask Vyra for the Plus plan.'
  throw new WebsiteError(409, message, { fieldErrors: { design: message } })
}

/** The websites' numbers together; null as soon as one of them has no limit. */
const together = (all: { limits: Limits }[], key: 'people' | 'storageGb' | 'visits'): number | null =>
  all.length && all.every((x) => x.limits[key] !== null) ? all.reduce((n, x) => n + x.limits[key]!, 0) : null
/** Helpers in the team and open invitations. The owner does not count. */
async function peopleNow(db: Db): Promise<number> {
  const [team, invited] = await Promise.all([
    db.user.count({ where: { active: true, role: { not: 'OWNER' } } }),
    db.teamInvite.count({ where: { userId: null, usedAt: null, withdrawnAt: null, expiresAt: { gt: new Date() }, wrongTries: { lt: 5 } } }),
  ])
  return team + invited
}
/** Inside the transaction that adds somebody, after an older link of the same person has ended. */
export async function needPlaceInTeam(db: Prisma.TransactionClient): Promise<void> {
  const limit = together(await limitsByWebsite(db), 'people')
  if (limit === null) return
  await db.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK}::int, 2)`
  if ((await peopleNow(db)) >= limit) throw new WebsiteError(409, `Your plan has room for ${limit === 1 ? 'one person' : `${limit} people`} besides you. Remove somebody or take a link back first, or ask Vyra for a bigger plan.`)
}

export interface PlanUse {
  websites: Record<string, { tier: string | null; next: { tier: string; from: string } | null; products: Use | null; designOk: boolean }>
  people: Use | null
  storageGb: Use | null
  /** Visits since the first day of this month, all websites together. */
  visits: Use | null
}
/** For the owner's plan. A count that cannot be read is left out; it never closes the screen. */
export async function planUse(db: PrismaClient): Promise<PlanUse> {
  const today = planDay(), all = await limitsByWebsite(db), plans = await readPlans(db)
  const count = async (limit: number | null, read: () => Promise<number>): Promise<Use | null> => {
    if (limit === null) return null
    try { return { used: await read(), limit } } catch (error) { console.error('[plans] could not count', error instanceof Error ? error.message : error); return null }
  }
  const websites = await Promise.all(all.map(async ({ website: w, limits }) => {
    const p = plans.get(websiteService(w.id)), tier = p && tierOn(p, today)
    return [websiteService(w.id), {
      tier: tier ? tierOf(tier).name : null, next: p?.nextTier && p.nextFrom && p.nextFrom > today ? { tier: tierOf(p.nextTier).name, from: p.nextFrom } : null,
      products: await count(limits.products, () => productsOn(db, w)), designOk: limits.designs.includes(w.design),
    }] as const
  }))
  const [people, storageGb, visits] = await Promise.all([
    count(together(all, 'people'), () => peopleNow(db)),
    count(together(all, 'storageGb'), async () => Math.round(((await storageBytes()) / 1024 ** 3) * 100) / 100),
    count(together(all, 'visits'), () => visitsSince(db, `${today.slice(0, 8)}01`)),
  ])
  return { websites: Object.fromEntries(websites), people, storageGb, visits }
}
/** Days that are added up already, and the visits of the days that are not yet. */
async function visitsSince(db: PrismaClient, first: string): Promise<number> {
  const [row] = await db.$queryRaw<{ n: bigint }[]>`
    SELECT (SELECT coalesce(sum(visits), 0) FROM "AnalyticsDailyVisits" WHERE day >= ${shopDayDate(first)}::date)
         + (SELECT count(*) FROM "AnalyticsEvent" e WHERE e.type = 'visit_start' AND e.day >= ${shopDayDate(first)}::date
            AND NOT EXISTS (SELECT 1 FROM "AnalyticsDailyVisits" d WHERE d.day = e.day)) AS n`
  return Number(row.n)
}
