// Public storefront queries (ZP-484), uncached. Server only.
//
// loadPublicCatalogue and loadPublicCategories are the only database reads
// for public data; ./cached caches exactly these two. The list/lookup
// functions below are uncached conveniences (tests, scripts) that answer
// from a freshly loaded catalogue with the same in-memory code (./catalogue).
//
// Visibility rule: a product is public only when it is published, has a slug
// and its category is published. A category is public only when published.
import { currentBrand, currentSite } from '@/lib/business-context'
import type { Prisma } from '@prisma/client'
import { isValidImageKey } from '@/lib/storage/keys'
import { isValidSlug } from '@/lib/storefront-model'
import type { Db } from '@/lib/storefront-model/db'
import { isSettingsImageKey } from '@/lib/site-settings/db'
import { liveSiteOffers, onThisSite, withOffer } from './site-offers'
import { toPublicCategory, type PublicCategory, type PublicProduct, type PublicProductRow } from './dto'
import {
  buildCatalogue,
  findProduct,
  relatedProducts,
  selectProducts,
  type CatalogueListOptions,
  type CatalogueReadOptions,
  type PublicCatalogue,
  type PublicProductPage,
  type PublishedProductResult,
} from './catalogue'

if (typeof window !== 'undefined') throw new Error('src/lib/storefront is server-only')

export type { PublicProductPage, PublishedProductResult } from './catalogue'

/** Where clause for "this product is on the public site". */
export const PUBLIC_PRODUCT_WHERE = {
  published: true,
  slug: { not: null },
  category: { is: { published: true } },
} satisfies Prisma.ProductWhereInput

export const PRODUCT_SELECT = {
  id: true,
  itemNumber: true,
  productName: true,
  publicName: true,
  slug: true,
  publicDescription: true,
  colours: true,
  sizes: true,
  sizesOut: true,
  coloursOut: true,
  // ZP-981: read to work out what is finished; the counts themselves never reach a customer.
  variants: { select: { size: true, colour: true, quantity: true, priceDiffUsd: true } },
  featured: true,
  sortOrder: true,
  published: true,
  publishedAt: true,
  priceDisplay: true,
  sellingPriceUsd: true,
  currentQuantity: true,
  listingType: true,
  preorderShipFrom: true,
  preorderShipTo: true,
  // ZP-507: public as `loves` (cached with the catalogue, never per tap).
  loveCount: true,
  // ZP-513: details card fields.
  fitNote: true,
  fabric: true,
  care: true,
  sizeChart: true,
  specs: true,
  category: { select: { slug: true, name: true, published: true } },
  images: { select: { id: true, imageKey: true, alt: true, sortOrder: true, isPrimary: true } },
  // ZP-501: the DTO keeps only { src, poster, width, height } of a READY video.
  video: { select: { status: true, videoKey: true, posterKey: true, width: true, height: true } },
} satisfies Prisma.ProductSelect

const CATEGORY_SELECT = {
  slug: true,
  name: true,
  description: true,
  heroImageKey: true,
  // ZP-1019: the feed order (ladies' pieces first).
  showLastInFeed: true,
} satisfies Prisma.CategorySelect

export type CatalogueLoadOptions = {
  now?: Date
  /** "Few left" threshold; site settings in ZP-486 (which then revalidates the catalogue). */
  fewLeftThreshold?: number
}

/** Every public product as a DTO, plus the old slugs of public products. */
export async function loadPublicCatalogue(db: Db, options: CatalogueLoadOptions = {}): Promise<PublicCatalogue> {
  const offers = await liveSiteOffers()
  const where = onThisSite(PUBLIC_PRODUCT_WHERE)
  const [rows, redirects] = await Promise.all([
    db.product.findMany({ where, select: PRODUCT_SELECT }) as Promise<PublicProductRow[]>,
    db.productSlugRedirect.findMany({
      where: { product: where },
      select: { oldSlug: true, product: { select: { slug: true } } },
    }),
  ])
  return buildCatalogue(
    offers ? rows.map((r) => withOffer(r, offers.get(r.id))) : rows,
    redirects.map((r) => ({ oldSlug: r.oldSlug, slug: r.product.slug ?? '' })),
    { now: options.now ?? new Date(), fewLeftThreshold: options.fewLeftThreshold },
  )
}

/** Published categories, by sortOrder then name. */
export async function loadPublicCategories(db: Db): Promise<PublicCategory[]> {
  // On a website with its own choice of products, only the categories it has something in.
  const onSite = currentSite() ? { products: { some: onThisSite(PUBLIC_PRODUCT_WHERE) } } : {}
  const rows = await db.category.findMany({
    where: { published: true, ...onSite },
    select: CATEGORY_SELECT,
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  })
  return rows.map(toPublicCategory)
}

// ─── Uncached conveniences (tests, scripts) ─────────────────────────────────

export type ProductReadOptions = CatalogueReadOptions & { fewLeftThreshold?: number }
export type ListPublishedProductsOptions = CatalogueListOptions & { fewLeftThreshold?: number }

export async function listPublishedProducts(
  db: Db,
  options: ListPublishedProductsOptions = {},
  now: Date = new Date(),
): Promise<PublicProductPage> {
  const catalogue = await loadPublicCatalogue(db, { now, fewLeftThreshold: options.fewLeftThreshold })
  return selectProducts(catalogue, options)
}

export async function getPublishedProductBySlug(
  db: Db,
  slug: string,
  options: ProductReadOptions = {},
  now: Date = new Date(),
): Promise<PublishedProductResult> {
  if (!isValidSlug(slug)) return null
  return findProduct(await loadPublicCatalogue(db, { now, fewLeftThreshold: options.fewLeftThreshold }), slug, options)
}

export async function listRelatedProducts(
  db: Db,
  slug: string,
  limit = 4,
  options: ProductReadOptions = {},
  now: Date = new Date(),
): Promise<PublicProduct[]> {
  if (!isValidSlug(slug)) return []
  const catalogue = await loadPublicCatalogue(db, { now, fewLeftThreshold: options.fewLeftThreshold })
  return relatedProducts(catalogue, slug, limit, options)
}

export const listPublishedCategories = loadPublicCategories

export async function getPublishedCategory(db: Db, slug: string): Promise<PublicCategory | null> {
  if (!isValidSlug(slug)) return null
  return (await loadPublicCategories(db)).find((c) => c.slug === slug) ?? null
}

/**
 * Whether an image key may be served publicly: it belongs to a ProductImage
 * of a public product (any one of them; keys are shared between products),
 * or it is the hero image of a published category, or it is one of the
 * CURRENT site settings pictures (hero desktop/mobile, about, share image;
 * settingsImageKeys, ZP-486), or an APPROVED review photo the customer agreed
 * to show, on a public piece (ZP-508). Not cached, so unpublishing or replacing a
 * picture takes effect at once for this check.
 */
export async function isPublicImageKey(db: Db, key: string): Promise<boolean> {
  if (!isValidImageKey(key)) return false
  if (currentBrand().logoKey === key) return true
  const site = currentSite()
  // The pictures this website's own offers use, not every picture of the product. Nearly every request ends here, so it is one small read.
  if (site && (await db.websiteOffer.findFirst({ where: { websiteId: site.id, live: true, imageKeys: { has: key }, product: PUBLIC_PRODUCT_WHERE }, select: { productId: true } }))) return true
  const where = onThisSite(PUBLIC_PRODUCT_WHERE)
  const [image, category, settings, review] = await Promise.all([
    site ? null : db.productImage.findFirst({ where: { imageKey: key, product: where }, select: { id: true } }),
    db.category.findFirst({ where: { heroImageKey: key, published: true, ...(site ? { products: { some: where } } : {}) }, select: { id: true } }),
    isSettingsImageKey(db, key),
    // ZP-508: a customer's review photo, only when APPROVED, with consent, on a public piece.
    db.review.findFirst({
      where: { photoKey: key, status: 'APPROVED', photoConsent: true, product: where },
      select: { id: true },
    }),
  ])
  return image !== null || category !== null || settings || review !== null
}
