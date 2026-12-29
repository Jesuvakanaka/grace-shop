// ZP-975: the owner's screens for a business's websites. Server only. Where the websites are kept is decided by the
// server that runs the app (WebsiteStore in src/lib/business-context.ts); a single-shop server has none.
import { connection } from 'next/server'
import type { Prisma, PrismaClient } from '@prisma/client'
import { currentBusiness, multiBusiness, type SiteOffer, type Website, type WebsitePatch, type WebsiteStore } from '@/lib/business-context'
import { readSiteSettings, updateSiteSettings } from '@/lib/site-settings/db'
import { getImageStorage } from '@/lib/storage/images'
import { compareGalleryImages, imageKeyFromImageUrl, publicPriceUsd } from '@/lib/storefront-model'
import { WebsiteError } from '@/lib/website/http'
import { revalidateStorefront } from '@/lib/website/revalidate'

export const PAGE_SIZE = 50

/** For pages: whether this back office has the websites screens. On a single-shop server the page stays prebuilt. */
export async function hasWebsites(): Promise<boolean> {
  if (!multiBusiness()) return false
  await connection()
  return !!currentBusiness()?.websites
}

function store(): WebsiteStore {
  const s = currentBusiness()?.websites
  if (!s) throw new WebsiteError(404, 'Not found')
  return s
}

async function find(siteId: string): Promise<{ websites: WebsiteStore; site: Website }> {
  const websites = store()
  const site = (await websites.list()).find((w) => w.id === siteId)
  if (!site) throw new WebsiteError(404, 'Website not found')
  return { websites, site }
}

/** A photo must be in this business's own storage. */
async function needPictures(keys: string[], field: string): Promise<void> {
  const storage = getImageStorage()
  const there = await Promise.all(keys.map((k) => storage.exists(k)))
  if (there.includes(false)) throw new WebsiteError(400, 'Upload the picture again.', { fieldErrors: { [field]: 'Upload the picture again.' } })
}

const PUBLISHED = { published: true, slug: { not: null }, category: { is: { published: true } } } satisfies Prisma.ProductWhereInput

const withNumber = async (db: PrismaClient, w: Website): Promise<Website> =>
  w.wholeCatalogue ? { ...w, whatsappNumber: (await readSiteSettings(db)).whatsappNumber } : w

export async function listWebsites(db: PrismaClient): Promise<(Website & { showing: number })[]> {
  const websites = store()
  return Promise.all(
    (await websites.list()).map(async (w) => {
      const ids = w.wholeCatalogue ? null : (await websites.offers(w.id)).filter((o) => o.live).map((o) => o.productId)
      return { ...(await withNumber(db, w)), showing: await db.product.count({ where: { ...PUBLISHED, ...(ids ? { id: { in: ids } } : {}) } }) }
    }),
  )
}

export async function saveWebsite(db: PrismaClient, siteId: string, patch: WebsitePatch, username: string): Promise<Website> {
  const { websites, site } = await find(siteId)
  if (patch.logoKey) await needPictures([patch.logoKey], 'logoKey')
  const { whatsappNumber, ...own } = patch
  if (site.wholeCatalogue) {
    // Its number is the business's own, the one in Site settings.
    if (whatsappNumber) await updateSiteSettings(db, { whatsappNumber }, username)
    await websites.save(siteId, own)
  } else await websites.save(siteId, patch)
  revalidateStorefront()
  return withNumber(db, (await find(siteId)).site)
}

/** A product as the owner sees it for one website. Never carries cost. */
export interface WebsiteProduct {
  id: number
  itemNumber: string
  name: string
  stock: number
  /** Published in Products with a published category; until then no website can show it. */
  ready: boolean
  /** The product's own photos, and any this website already uses. */
  photoKeys: string[]
  /** What this website shows, or null when it was never set: then `start` holds the product's own details. */
  offer: SiteOffer | null
  start: Pick<SiteOffer, 'title' | 'priceUsd' | 'imageKeys'>
}

const SELECT = {
  id: true, itemNumber: true, productName: true, publicName: true, currentQuantity: true, published: true, slug: true, priceDisplay: true, sellingPriceUsd: true, imageUrl: true,
  category: { select: { published: true } },
  images: { select: { id: true, imageKey: true, sortOrder: true, isPrimary: true } },
} satisfies Prisma.ProductSelect

function toWebsiteProduct(p: Prisma.ProductGetPayload<{ select: typeof SELECT }>, offer: SiteOffer | null): WebsiteProduct {
  const gallery = [...p.images].sort(compareGalleryImages).map((i) => i.imageKey)
  const main = imageKeyFromImageUrl(p.imageUrl)
  const own = gallery.length ? gallery : main ? [main] : []
  const price = publicPriceUsd(p)
  return {
    id: p.id, itemNumber: p.itemNumber, name: p.productName, stock: p.currentQuantity,
    ready: p.published && !!p.slug && !!p.category?.published,
    photoKeys: [...new Set([...own, ...(offer?.imageKeys ?? [])])],
    offer, start: { title: p.publicName ?? p.productName, priceUsd: price, imageKeys: own },
  }
}

export async function listWebsiteProducts(db: PrismaClient, siteId: string, o: { q: string; page: number; showing: boolean }) {
  const { websites, site } = await find(siteId)
  if (site.wholeCatalogue) return { site: await withNumber(db, site), products: [], total: 0, pageSize: PAGE_SIZE }
  const offers = new Map((await websites.offers(siteId)).map((x) => [x.productId, x]))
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
export async function saveOffer(db: PrismaClient, siteId: string, offer: SiteOffer): Promise<WebsiteProduct> {
  const { websites, site } = await find(siteId)
  if (site.wholeCatalogue) throw new WebsiteError(400, 'This website shows your products as they are. Change them in Products.')
  const product = await db.product.findUnique({ where: { id: offer.productId }, select: SELECT })
  if (!product) throw new WebsiteError(404, 'Product not found')
  const before = toWebsiteProduct(product, null)
  if (offer.live && !before.ready) throw new WebsiteError(409, 'Publish this product in Products first.')
  // Photos already in use are not checked again, so a product can always be taken off.
  const used = (await websites.offers(siteId)).find((o) => o.productId === offer.productId)?.imageKeys ?? []
  await needPictures(offer.imageKeys.filter((k) => !used.includes(k)), 'imageKeys')
  await websites.saveOffer(siteId, offer)
  revalidateStorefront()
  return toWebsiteProduct(product, offer)
}
