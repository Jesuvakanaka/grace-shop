// Makes the two made-up businesses usable by the real Grace Shop app: people, website settings, published products,
// one unpublished product and one contact each. Record ids, item numbers, slugs and usernames match on purpose.
import { cp } from 'node:fs/promises'
import path from 'node:path'
import * as bcrypt from 'bcryptjs'
import { imageUrlForKey } from '../../src/lib/storage/keys'
import { openDb, setup, type State } from './fixture'

export type RealBusiness = { id: string; shopHost: string; adminHost: string; whatsapp: string; password: string }
export const REAL: RealBusiness[] = [
  { id: 'a', shopHost: 'a.localhost', adminHost: 'admin-a.localhost', whatsapp: '+263770000001', password: 'made-up-password-a' },
  { id: 'b', shopHost: 'b.localhost', adminHost: 'admin-b.localhost', whatsapp: '+263770000003', password: 'made-up-password-b' },
]

export async function setupReal(): Promise<State> {
  const state = await setup()
  for (const biz of REAL) {
    const db = openDb(state.businessUrls[biz.id])
    const password = await bcrypt.hash(biz.password, 4)
    await db.user.create({ data: { username: 'owner', password, fullName: `Owner ${biz.id.toUpperCase()}`, role: 'OWNER' } })
    const [site] = await db.$queryRaw<{ name: string; tagline: string }[]>`SELECT name, tagline FROM vs11_site ORDER BY site_key LIMIT 1`
    const settings = { whatsappNumber: biz.whatsapp, enquiryTemplate: `Hi ${site.name}, I'm interested in {product} ({url})`, generalEnquiryMessage: `Hi ${site.name}`, seoTitle: site.name, heroHeadline: site.name, heroSubline: site.tagline }
    await db.siteSettings.upsert({ where: { id: 1 }, update: settings, create: { id: 1, ...settings } })
    const category = await db.category.create({ data: { name: `Range ${biz.id.toUpperCase()}`, slug: 'range', published: true } })
    if (biz.id === 'b') await db.product.create({ data: { itemNumber: 'SKU-004', productName: 'Belt B', openingQuantity: 2, currentQuantity: 2 } })
    await db.product.create({ data: { itemNumber: 'SKU-005', productName: `Secret draft ${biz.id.toUpperCase()}`, slug: `draft-${biz.id}`, categoryId: category.id } })
    const offers = await db.$queryRaw<{ product_id: number; title: string; price: number; image_key: string }[]>`
      SELECT DISTINCT ON (product_id) product_id, title, price_usd::float8 AS price, image_key FROM vs11_offer ORDER BY product_id, site_key`
    for (const o of offers) {
      await db.product.update({ where: { id: o.product_id }, data: {
        publicName: o.title, slug: `piece-${o.product_id}`, published: true, publishedAt: new Date(), priceDisplay: 'SHOW_PRICE', sellingPriceUsd: o.price,
        categoryId: category.id, imageUrl: imageUrlForKey(o.image_key), images: { create: { imageKey: o.image_key, isPrimary: true, alt: o.title } } } })
    }
    await db.marketingContact.create({ data: { name: `Customer of ${biz.id.toUpperCase()}`, phone: '+263770009999', source: 'MANUAL', createdBy: 'owner' } })
    await db.$executeRaw`DELETE FROM vs11_offer` // only the first demo uses these
    await db.$disconnect()
    await cp(path.join(state.mediaRoot, biz.id), path.join(state.mediaRoot, 'shared'), { recursive: true }) // the one folder today's app knows
  }
  return state
}
