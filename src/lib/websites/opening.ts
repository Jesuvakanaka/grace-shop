// ZP-1675, ZP-980: a new website is private until its owner opens it. This says what is still missing, and opens it. The
// free trial begins on that day and not before (VS11 offer). Server only.
import type { Prisma, PrismaClient } from '@prisma/client'
import type { Website } from '@/lib/business-context'
import { WEBSITE_TERMS, websitePrice, type Agreement } from '@/lib/plans/agreement'
import { agree, hasAgreed } from '@/lib/plans/agreements'
import { planDay, readPlans, startOnOpening, type TrialState, trialState } from '@/lib/plans/service'
import { websiteService } from '@/lib/plans/stages'
import { TRIAL_PRODUCTS, tierOn } from '@/lib/plans/tiers'
import { readSiteSettings } from '@/lib/site-settings/db'
import { WebsiteError } from '@/lib/website/error'
import { revalidateStorefront } from '@/lib/website/revalidate'

type Db = PrismaClient | Prisma.TransactionClient
export interface Opening {
  open: boolean
  /** The number customers write to, and whether a test message reached it. */
  number: string | null
  numberTested: boolean
  products: number
  terms: boolean
  /** The owner looked at it privately at its real address, so the address works too. */
  seen: boolean
  /** How it is paid from the day it opens. */
  plan: TrialState
  /** What the owner agrees to, with the price from the day it opens. Null while there is no plan and no trial left. */
  agreement: Agreement | null
  agreed: boolean
}

export async function openingOf(db: Db, site: Website): Promise<Opening> {
  const row = await db.website.findUniqueOrThrow({ where: { id: site.id }, select: { openedAt: true, seenAt: true, testedNumber: true, terms: true, whatsappNumber: true } })
  const number = row.whatsappNumber ?? (await readSiteSettings(db as PrismaClient)).whatsappNumber
  const products = await db.product.count({ where: { published: true, slug: { not: null }, category: { is: { published: true } }, ...(site.wholeCatalogue ? {} : { websiteOffers: { some: { websiteId: site.id, live: true } } }) } })
  const service = websiteService(site.id), plan = await trialState(db, service), mine = (await readPlans(db)).get(service)
  const price = websitePrice(plan, mine ? tierOn(mine, planDay()) : null)
  const agreement = price === null ? null : { ...WEBSITE_TERMS, price }
  return { agreement, agreed: agreement !== null && (await hasAgreed(db, service, agreement)), open: row.openedAt !== null, number, numberTested: number !== null && row.testedNumber === number, products, terms: row.terms.trim() !== '', seen: row.seenAt !== null, plan }
}

/** What stops it from opening, in the owner's words. */
export function missing(o: Opening): string[] {
  return [
    ...(!o.number ? ['Write the WhatsApp number customers should use.'] : !o.numberTested ? ['Send yourself a test message on WhatsApp.'] : []),
    ...(!o.products ? ['Put at least one product on this website.'] : []),
    ...(!o.terms ? ['Write how customers pay, get their things and change them.'] : []),
    ...(!o.seen ? ['Look at the website once yourself.'] : []),
    ...(o.agreement && !o.agreed ? ['Read what you agree to, and what it costs.'] : []),
    ...(o.plan === 'none' ? ['This website needs a plan. Speak to Vyra.'] : []),
    ...(o.plan === 'trial' && o.products > TRIAL_PRODUCTS ? [`The free trial shows up to ${TRIAL_PRODUCTS} products, and you chose ${o.products}. Take some off, or ask Vyra for a plan.`] : []),
  ]
}

/** The owner says a test message arrived, at the number it was sent to and no other. */
export async function numberWorks(db: PrismaClient, site: Website, number: unknown): Promise<void> {
  const now = (await openingOf(db, site)).number
  if (!now || number !== now) throw new WebsiteError(409, 'The number was changed. Send a new test message.')
  await db.website.update({ where: { id: site.id }, data: { testedNumber: now } })
}

export async function agreeToOpen(db: PrismaClient, site: Website, seen: { version?: unknown; price?: unknown }, actor: string): Promise<void> {
  const { agreement } = await openingOf(db, site)
  if (!agreement) throw new WebsiteError(409, 'This website needs a plan. Speak to Vyra.')
  await agree(db, websiteService(site.id), agreement, seen, actor)
}

export async function openWebsite(db: PrismaClient, site: Website, actor: string): Promise<void> {
  await startOnOpening(db, websiteService(site.id), actor, async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Website" WHERE id = ${site.id} FOR UPDATE`
    const o = await openingOf(tx, site)
    if (o.open) return false
    const left = missing(o)
    if (left.length) throw new WebsiteError(409, left[0], { missing: left })
    await tx.website.update({ where: { id: site.id }, data: { openedAt: new Date(), openedBy: actor } })
    return true
  })
  revalidateStorefront()
}
