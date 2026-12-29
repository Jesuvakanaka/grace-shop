// Makes the two made-up businesses usable by the real Grace Shop app: people, website settings, published products,
// one unpublished product and one contact each. Business A has two websites with their own names, logos, titles, prices and photos. Record ids, item numbers, slugs and usernames match on purpose.
import { cp } from 'node:fs/promises'
import path from 'node:path'
import { Prisma } from '@prisma/client'
import * as bcrypt from 'bcryptjs'
import sharp from 'sharp'
import { saveProductImage } from '../../src/lib/storage/images'
import { LocalImageStorage } from '../../src/lib/storage/local'
import { imageUrlForKey } from '../../src/lib/storage/keys'
import { post } from '../../src/lib/studio/credits'
import { openDb, setup, type State } from './fixture'

export type RealSite = { key: string; host: string; name: string; tagline: string; whatsapp: string; logo: string }
export type RealBusiness = { id: string; name: string; shopHost: string; adminHost: string; whatsapp: string; password: string; sites: RealSite[] }
const A_SITES: RealSite[] = [
  { key: 'a1', host: 'a.localhost', name: 'Msasa Style', tagline: 'Dresses and accessories', whatsapp: '+263770000001', logo: '<circle cx="100" cy="100" r="92" fill="#8a3b5c"/><path d="M70 45 L88 70 H112 L130 45 L142 55 L122 95 L150 160 H50 L78 95 L58 55 Z" fill="#fff"/>' },
  { key: 'a2', host: 'a2.localhost', name: 'Msasa Tech', tagline: 'Phones and accessories', whatsapp: '+263770000002', logo: '<rect x="8" y="8" width="184" height="184" rx="40" fill="#1f4f8f"/><path d="M112 28 L58 112 H96 L84 172 L142 84 H104 Z" fill="#fff"/>' },
]
export const REAL: RealBusiness[] = [
  // Two websites, one back office, one catalogue and one stock count. The business itself has no logo.
  { id: 'a', name: 'Msasa Trading', shopHost: 'a.localhost', adminHost: 'admin-a.localhost', whatsapp: '+263770000001', password: 'made-up-password-a', sites: A_SITES },
  // One website.
  { id: 'b', name: 'Jacaranda Menswear', shopHost: 'b.localhost', adminHost: 'admin-b.localhost', whatsapp: '+263770000003', password: 'made-up-password-b', sites: [] },
]
const B_LOGO = '<path d="M100 10 L185 60 V140 L100 190 L15 140 V60 Z" fill="#4b3f8f"/><path d="M118 50 V122 A24 24 0 0 1 70 122" stroke="#fff" stroke-width="18" fill="none"/>'
/** Logo picture keys by site key, or by business id for a business with one website. */
export type Logos = Record<string, string>
const CATEGORIES: Record<string, [string, string][]> = {
  a: [['Dresses', 'dresses'], ['Pouches', 'pouches'], ['Phones', 'phones'], ['Phones', 'phones']], // by product, in id order
  b: [['Range B', 'range'], ['Range B', 'range'], ['Range B', 'range']],
}

export async function setupReal(): Promise<State & { logos: Logos }> {
  const state = { ...(await setup()), logos: {} as Logos }
  for (const biz of REAL) {
    const db = openDb(state.businessUrls[biz.id])
    const media = new LocalImageStorage(path.join(state.mediaRoot, biz.id))
    const logo = async (id: string, shape: string) => {
      const png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">${shape}</svg>`)).png().toBuffer()
      state.logos[id] = (await saveProductImage(png, media)).key
    }
    for (const s of biz.sites) await logo(s.key, s.logo)
    if (biz.id === 'b') await logo('b', B_LOGO)
    const password = await bcrypt.hash(biz.password, 4)
    await db.user.create({ data: { username: 'owner', password, fullName: `Owner ${biz.id.toUpperCase()}`, role: 'OWNER' } })
    await db.user.create({ data: { username: 'helper', password, fullName: `Helper ${biz.id.toUpperCase()}`, role: 'STAFF' } })
    // Only the number: the greetings stay at the app's defaults, which must use the shop's own name.
    await db.siteSettings.upsert({ where: { id: 1 }, update: { whatsappNumber: biz.whatsapp, phone: biz.whatsapp }, create: { id: 1, whatsappNumber: biz.whatsapp, phone: biz.whatsapp } })
    const categories: Record<string, number> = {}
    for (const [name, slug] of CATEGORIES[biz.id]) categories[slug] ??= (await db.category.create({ data: { name, slug, published: true } })).id
    const categoryOf = (productId: number) => categories[CATEGORIES[biz.id][productId - 1][1]]
    if (biz.id === 'b') await db.product.create({ data: { itemNumber: 'SKU-004', productName: 'Belt B', openingQuantity: 2, currentQuantity: 2 } })
    await db.product.create({ data: { itemNumber: 'SKU-005', productName: `Secret draft ${biz.id.toUpperCase()}`, slug: `draft-${biz.id}`, categoryId: categoryOf(1) } })
    const offers = await db.$queryRaw<{ product_id: number; title: string; price: number; image_key: string }[]>`
      SELECT DISTINCT ON (product_id) product_id, title, price_usd::float8 AS price, image_key FROM vs11_offer ORDER BY product_id, site_key`
    for (const o of offers) {
      await db.product.update({ where: { id: o.product_id }, data: {
        publicName: o.title, slug: `piece-${o.product_id}`, published: true, publishedAt: new Date(), priceDisplay: 'SHOW_PRICE', sellingPriceUsd: o.price,
        categoryId: categoryOf(o.product_id), imageUrl: imageUrlForKey(o.image_key), images: { create: { imageKey: o.image_key, isPrimary: true, alt: o.title } } } })
    }
    await db.marketingContact.create({ data: { name: `Customer of ${biz.id.toUpperCase()}`, phone: '+263770009999', source: 'MANUAL', createdBy: 'owner' } })
    // Made-up Studio credits, for business A only.
    if (biz.id === 'a') await post(db, 'FUND', 500, 'made-up-payment', 'fixture')
    // The websites as the app keeps them. A business with one website shows its catalogue as it is, so it has no offers.
    await db.$executeRaw`
      INSERT INTO "Website" (id, name, tagline, "whatsappNumber", sells, design, "wholeCatalogue", "openedAt", "updatedAt")
      SELECT site_key, name, tagline, ${biz.sites.length ? Prisma.sql`whatsapp` : null}, ${Prisma.raw(`CASE site_key WHEN 'a2' THEN 'OTHER' ELSE 'FASHION' END::"WebsiteSells", CASE site_key WHEN 'a2' THEN 'TECHNOLOGY' ELSE 'IMMERSIVE' END::"WebsiteDesign"`)}, ${!biz.sites.length}, now(), now() FROM vs11_site`
    for (const key of biz.sites.length ? biz.sites.map((s) => s.key) : ['b1']) await db.website.update({ where: { id: key }, data: { logoKey: state.logos[key === 'b1' ? 'b' : key] } })
    if (biz.sites.length) await db.$executeRaw`
      INSERT INTO "WebsiteOffer" ("websiteId", "productId", title, "priceUsd", "imageKeys", live, "updatedAt") SELECT site_key, product_id, title, price_usd, ARRAY[image_key], live, now() FROM vs11_offer`
    await db.$disconnect()
    await cp(path.join(state.mediaRoot, biz.id), path.join(state.mediaRoot, 'shared'), { recursive: true }) // the one folder today's app knows
  }
  return state
}
