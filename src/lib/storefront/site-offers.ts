// ZP-975: a website that shows its own choice of the business's products, with its own titles, prices and photos.
// Server only. With no such website (a single shop, or a business with one website) nothing here changes anything.
import type { Prisma } from '@prisma/client'
import { currentSite, type SiteOffer } from '@/lib/business-context'
import prisma from '@/lib/db'
import { readOffers } from '@/lib/websites/store'
import type { PublicProductRow } from './dto'

/** The live offers of the website being served, by product id; null when it shows the catalogue as it is. */
/** `only`: one product's offer is wanted (ZP-981: then only that one is read, not the website's whole list). */
export async function liveSiteOffers(only?: number): Promise<Map<number, SiteOffer> | null> {
  const site = currentSite()
  if (!site) return null
  return new Map((await readOffers(prisma, site.id, { live: true, ...(only === undefined ? {} : { productId: only }) })).map((o) => [o.productId, o]))
}

/** `where`, limited to the products this website offers. */
export function onThisSite<W extends Omit<Prisma.ProductWhereInput, 'websiteOffers'>>(where: W): W & Pick<Prisma.ProductWhereInput, 'websiteOffers'> {
  const site = currentSite()
  return site ? { ...where, websiteOffers: { some: { websiteId: site.id, live: true } } } : where
}

/** The product row as this website shows it. Everything else (stock, sizes, description) stays the product's own. */
export function withOffer(row: PublicProductRow, offer: SiteOffer | undefined): PublicProductRow {
  if (!offer) return row
  return {
    ...row,
    publicName: offer.title,
    priceDisplay: offer.priceUsd === null ? 'ASK_FOR_PRICE' : 'SHOW_PRICE',
    sellingPriceUsd: offer.priceUsd ?? 0,
    images: offer.imageKeys.map((imageKey, i) => ({ id: i, imageKey, alt: offer.title, sortOrder: i, isPrimary: i === 0 })),
  }
}
