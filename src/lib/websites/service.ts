// ZP-975: the owner's screens for a business's websites. Server only. A single-shop server has none.
import { connection } from 'next/server'
import type { Prisma, PrismaClient } from '@prisma/client'
import { currentBusiness, multiBusiness, type SiteOffer, type Website, type WebsitePatch } from '@/lib/business-context'
import { needDesign } from '@/lib/plans/usage'
import { readSettingsAs, readSiteSettings, updateSiteSettings } from '@/lib/site-settings/db'
import { getImageStorage } from '@/lib/storage/images'
import { compareGalleryImages, imageKeyFromImageUrl, publicPriceUsd } from '@/lib/storefront-model'
import { ensurePrimaryImage, publishProduct } from '@/lib/storefront-model/db'
import { WebsiteError } from '@/lib/website/http'
import { describeMissing } from '@/lib/website/labels'
import { revalidateStorefront } from '@/lib/website/revalidate'
import { readOwnDetails, type OwnDetailsPatch } from './own-details'
import { brandOf, readOffers, readWebsites, writeOffer, writeWebsite } from './store'

export const PAGE_SIZE = 50

/** For pages: whether this back office has the websites screens. On a single-shop server the page stays prebuilt. */
export async function hasWebsites(): Promise<boolean> {
  if (!multiBusiness()) return false
  await connection()
  return !!currentBusiness()?.websites
}

/** This business's websites. */
export async function myWebsites(db: PrismaClient): Promise<Website[]> {
  const hosts = currentBusiness()?.websites
  if (!hosts) throw new WebsiteError(404, 'Not found')
  return readWebsites(db, hosts)
}

export async function websiteById(db: PrismaClient, siteId: string): Promise<Website> {
  const site = (await myWebsites(db)).find((w) => w.id === siteId)
  if (!site) throw new WebsiteError(404, 'Website not found')
  return site
}

/** A photo must be in this business's own storage. */
export async function needPictures(keys: string[], field: string): Promise<void> {
  const storage = getImageStorage()
  const there = await Promise.all(keys.map((k) => storage.exists(k)))
  if (there.includes(false)) throw new WebsiteError(400, 'Upload the picture again.', { fieldErrors: { [field]: 'Upload the picture again.' } })
}

const PUBLISHED = { published: true, slug: { not: null }, category: { is: { published: true } } } satisfies Prisma.ProductWhereInput

const withNumber = async (db: PrismaClient, w: Website): Promise<Website> =>
  w.whatsappNumber ? w : { ...w, whatsappNumber: (await readSiteSettings(db)).whatsappNumber }

export async function listWebsites(db: PrismaClient): Promise<(Website & { showing: number })[]> {
  return Promise.all(
    (await myWebsites(db)).map(async (w) => {
      const ids = w.wholeCatalogue ? null : (await readOffers(db, w.id, { live: true })).map((o) => o.productId)
      return { ...(await withNumber(db, w)), showing: await db.product.count({ where: { ...PUBLISHED, ...(ids ? { id: { in: ids } } : {}) } }) }
    }),
  )
}

export async function saveWebsite(db: PrismaClient, siteId: string, patch: WebsitePatch, username: string): Promise<Website> {
  const site = await websiteById(db, siteId)
  if (patch.design) await needDesign(db, siteId, patch.design)
  if (patch.logoKey) await needPictures([patch.logoKey], 'logoKey')
  const { whatsappNumber, ...own } = patch
  if (site.wholeCatalogue) {
    // Its number is the business's own, the one in Site settings.
    if (whatsappNumber) await updateSiteSettings(db, { whatsappNumber }, username)
    await writeWebsite(db, siteId, own, username)
  } else await writeWebsite(db, siteId, patch, username)
  revalidateStorefront()
  return withNumber(db, await websiteById(db, siteId))
}

/** The website's own details, and what the business's Site settings would show there instead. */
export async function ownDetailsOf(db: PrismaClient, siteId: string) {
  const site = await websiteById(db, siteId), shop = await readSettingsAs(db, brandOf(site))
  return { site: await withNumber(db, site), shop: { ...shop, ...(site.whatsappNumber ? { phone: site.whatsappNumber } : {}) } }
}

/** Only the groups that are sent change. */
export async function saveOwnDetails(db: PrismaClient, siteId: string, patch: OwnDetailsPatch, username: string) {
  const site = await websiteById(db, siteId)
  if (site.wholeCatalogue) throw new WebsiteError(400, 'This is your only website. Change these details in Site settings.')
  const picture = patch.story?.aboutImageKey
  if (picture && picture !== site.own.story?.aboutImageKey) await needPictures([picture], 'aboutImageKey')
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Website" WHERE id = ${siteId} FOR UPDATE`
    const { ownDetails } = await tx.website.findUniqueOrThrow({ where: { id: siteId }, select: { ownDetails: true } })
    const next = Object.fromEntries(Object.entries({ ...readOwnDetails(ownDetails), ...patch }).filter(([, v]) => v))
    await tx.website.update({ where: { id: siteId }, data: { ownDetails: next as Prisma.InputJsonObject, updatedBy: username } })
  })
  revalidateStorefront()
  return ownDetailsOf(db, siteId)
}

/** A product as the owner sees it for one website. Never carries cost. */
export interface WebsiteProduct {
  id: number
  itemNumber: string
  name: string
  stock: number
  /** Published with a published category. A website shows it only then. */
  ready: boolean
  /** Why no website can show it yet, in the owner's words; null when one can. */
  needs: string | null
  /** The product's own photos, and any this website already uses. */
  photoKeys: string[]
  /** What this website shows, or null when it was never set: then `start` holds the product's own details. */
  offer: SiteOffer | null
  start: Pick<SiteOffer, 'title' | 'priceUsd' | 'imageKeys'>
}

const SELECT = {
  id: true, itemNumber: true, productName: true, publicName: true, currentQuantity: true, published: true, publishedAt: true, slug: true, priceDisplay: true, sellingPriceUsd: true, imageUrl: true,
  category: { select: { name: true, published: true } },
  images: { select: { id: true, imageKey: true, sortOrder: true, isPrimary: true } },
} satisfies Prisma.ProductSelect

/** A product that was never published is published when a website first shows it. One the owner hid stays hidden. */
function whatItNeeds(p: { published: boolean; publishedAt: Date | null; category: { name: string; published: boolean } | null }, photos: number): string | null {
  if (!p.category) return 'Choose a category for this product first.'
  if (!p.category.published) return `Its category, ${p.category.name}, is hidden. Show the category first.`
  if (!photos) return 'Add a photo to this product first.'
  return p.published || !p.publishedAt ? null : 'You hid this product from every website. Publish it again first.'
}

function toWebsiteProduct(p: Prisma.ProductGetPayload<{ select: typeof SELECT }>, offer: SiteOffer | null): WebsiteProduct {
  const gallery = [...p.images].sort(compareGalleryImages).map((i) => i.imageKey)
  const main = imageKeyFromImageUrl(p.imageUrl)
  const own = gallery.length ? gallery : main ? [main] : []
  const price = publicPriceUsd(p)
  return {
    id: p.id, itemNumber: p.itemNumber, name: p.publicName ?? p.productName, stock: p.currentQuantity,
    ready: p.published && !!p.slug && !!p.category?.published, needs: whatItNeeds(p, own.length),
    photoKeys: [...new Set([...own, ...(offer?.imageKeys ?? [])])],
    offer, start: { title: p.publicName ?? p.productName, priceUsd: price, imageKeys: own },
  }
}

export async function listWebsiteProducts(db: PrismaClient, siteId: string, o: { q: string; page: number; showing: boolean }) {
  const site = await withNumber(db, await websiteById(db, siteId))
  if (site.wholeCatalogue) return { site, products: [], total: 0, pageSize: PAGE_SIZE }
  const offers = new Map((await readOffers(db, siteId)).map((x) => [x.productId, x]))
  const text = { contains: o.q, mode: 'insensitive' as const }
  const titled = [...offers.values()].filter((x) => x.title.toLowerCase().includes(o.q.toLowerCase())).map((x) => x.productId)
  const where: Prisma.ProductWhereInput = {
    AND: [
      o.q ? { OR: [{ productName: text }, { publicName: text }, { itemNumber: text }, { id: { in: titled } }] } : {},
      o.showing ? { ...PUBLISHED, id: { in: [...offers.values()].filter((x) => x.live).map((x) => x.productId) } } : {},
    ],
  }
  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({ where, select: SELECT, orderBy: { id: 'desc' }, skip: (o.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ])
  return { site, products: rows.map((p) => toWebsiteProduct(p, offers.get(p.id) ?? null)), total, pageSize: PAGE_SIZE }
}

/** Set what one website shows for one product. The product itself, its stock and the other websites do not change. */
export async function saveOffer(db: PrismaClient, siteId: string, offer: SiteOffer, username: string): Promise<WebsiteProduct> {
  const site = await websiteById(db, siteId)
  if (site.wholeCatalogue) throw new WebsiteError(400, 'This website shows your products as they are. Change them in Products.')
  const read = () => db.product.findUnique({ where: { id: offer.productId }, select: SELECT })
  const product = await read()
  if (!product) throw new WebsiteError(404, 'Product not found')
  const before = toWebsiteProduct(product, null)
  if (offer.live && before.needs) throw new WebsiteError(409, before.needs)
  // Photos already in use are not checked again, so a product can always be taken off.
  const used = (await readOffers(db, siteId)).find((o) => o.productId === offer.productId)?.imageKeys ?? []
  await needPictures(offer.imageKeys.filter((k) => !used.includes(k)), 'imageKeys')
  await db.$transaction(async (tx) => {
    await writeOffer(tx, siteId, offer, username)
    if (offer.live && !before.ready) {
      await ensurePrimaryImage(tx, offer.productId) // a picture from before galleries counts as its photo
      const r = await publishProduct(tx, offer.productId, { publish: true })
      if (!r.ok) throw new WebsiteError(409, `${describeMissing(r.missing)} first.`)
    }
  })
  revalidateStorefront()
  return toWebsiteProduct((await read()) ?? product, offer)
}
