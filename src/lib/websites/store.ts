// ZP-975: a business's websites and what each shows, in the business's own database (Website, WebsiteOffer).
// A website's address is not in the database: the server's list of addresses says which website, and whose, it is.
import type { Prisma, PrismaClient, WebsiteBackground, WebsiteDesign } from '@prisma/client'
import type { Brand, Design } from '@/lib/brand'
import type { SiteOffer, Website, WebsitePatch } from '@/lib/business-context'
import { needPlaceOn } from '@/lib/plans/usage'
import type { SiteBackground } from './colours'
import { readOwnDetails } from './own-details'

type Db = PrismaClient | Prisma.TransactionClient

/** The websites that have an address, in the owner's order. `hosts` is website id -> address. */
export async function readWebsites(db: Db, hosts: Record<string, string>): Promise<Website[]> {
  const rows = await db.website.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
  return rows
    .filter((w) => Object.hasOwn(hosts, w.id))
    .map(({ id, name, tagline, logoKey, whatsappNumber, sells, design, mainColour, background, wholeCatalogue, openedAt, terms, ownDetails }) => ({
      id, host: hosts[id], name, tagline, logoKey, whatsappNumber, sells: sells === 'OTHER' ? 'other' : 'fashion', design: design.toLowerCase() as Design, mainColour,
      background: background.toLowerCase() as SiteBackground, wholeCatalogue, open: openedAt !== null, terms, own: readOwnDetails(ownDetails),
    }))
}

export const brandOf = (w: Website): Brand => ({ name: w.name, tagline: w.tagline, logoKey: w.logoKey, sells: w.sells, design: w.design, colours: { mainColour: w.mainColour, background: w.background }, ...(w.open ? {} : { notOpen: true as const }), ...(w.terms.trim() ? { terms: true as const } : {}) })

export async function writeWebsite(db: Db, id: string, { sells, design, background, ...rest }: WebsitePatch, updatedBy: string): Promise<void> {
  await db.website.update({ where: { id }, data: { ...rest, ...(sells ? { sells: sells === 'other' ? 'OTHER' : 'FASHION' } : {}), ...(design ? { design: design.toUpperCase() as WebsiteDesign } : {}), ...(background ? { background: background.toUpperCase() as WebsiteBackground } : {}), updatedBy } })
}

export async function readOffers(db: Db, websiteId: string, where: { live?: boolean } = {}): Promise<SiteOffer[]> {
  const rows = await db.websiteOffer.findMany({ where: { websiteId, ...where }, select: { productId: true, title: true, priceUsd: true, imageKeys: true, live: true } })
  return rows.map((o) => ({ ...o, priceUsd: o.priceUsd === null ? null : Number(o.priceUsd) }))
}

/** Inside a transaction when `live`: the plan's last place is given once. */
export async function writeOffer(db: Db, websiteId: string, offer: SiteOffer, updatedBy: string): Promise<void> {
  if (offer.live) await needPlaceOn(db, websiteId, offer.productId)
  await putOffer(db, websiteId, offer, updatedBy)
}
/** Whatever the plan says: only for what a website shows already. */
export async function putOffer(db: Db, websiteId: string, { productId, ...data }: SiteOffer, updatedBy: string): Promise<void> {
  await db.websiteOffer.upsert({
    where: { websiteId_productId: { websiteId, productId } },
    create: { websiteId, productId, ...data, updatedBy },
    update: { ...data, updatedBy },
  })
}

/** True while a logo or an offer, live or not, uses this picture. */
export async function isWebsitePicture(db: Db, key: string): Promise<boolean> {
  const [logo, offer] = await Promise.all([
    db.website.findFirst({ where: { logoKey: key }, select: { id: true } }),
    db.websiteOffer.findFirst({ where: { imageKeys: { has: key } }, select: { productId: true } }),
  ])
  return !!(logo || offer)
}
