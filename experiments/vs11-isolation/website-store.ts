// Demo storage for a business's websites: two tables in the business's own database (SITE_SQL in fixture.ts). They are
// not in the app's schema or migrations; where they live for real waits for the architecture decision.
import type { PrismaClient } from '@prisma/client'
import type { SiteOffer, Website, WebsiteStore } from '../../src/lib/business-context'
import type { RealBusiness } from './real-fixture'

export function demoWebsites(db: PrismaClient, business: RealBusiness): WebsiteStore {
  const single = !business.sites.length
  const hostOf = (key: string) => business.sites.find((s) => s.key === key)?.host ?? business.shopHost
  return {
    async list() {
      const rows = await db.$queryRaw<Omit<Website, 'host' | 'wholeCatalogue'>[]>`
        SELECT site_key AS id, name, tagline, logo_key AS "logoKey", whatsapp AS "whatsappNumber" FROM vs11_site ORDER BY site_key`
      return rows.map((r) => ({ ...r, host: hostOf(r.id), wholeCatalogue: single, whatsappNumber: single ? null : r.whatsappNumber }))
    },
    async save(id, p) {
      await db.$transaction(async (tx) => {
        if (p.name !== undefined) await tx.$executeRaw`UPDATE vs11_site SET name = ${p.name} WHERE site_key = ${id}`
        if (p.tagline !== undefined) await tx.$executeRaw`UPDATE vs11_site SET tagline = ${p.tagline} WHERE site_key = ${id}`
        if (p.logoKey !== undefined) await tx.$executeRaw`UPDATE vs11_site SET logo_key = ${p.logoKey} WHERE site_key = ${id}`
        if (p.whatsappNumber != null) await tx.$executeRaw`UPDATE vs11_site SET whatsapp = ${p.whatsappNumber} WHERE site_key = ${id}`
      })
    },
    offers: (id) => db.$queryRaw<SiteOffer[]>`
      SELECT product_id AS "productId", title, price_usd::float8 AS "priceUsd", COALESCE(image_keys, ARRAY[image_key]) AS "imageKeys", live FROM vs11_offer WHERE site_key = ${id}`,
    async saveOffer(id, o) {
      await db.$executeRaw`
        INSERT INTO vs11_offer (site_key, product_id, title, price_usd, image_key, image_keys, live)
        VALUES (${id}, ${o.productId}, ${o.title}, ${o.priceUsd}::float8::numeric(10,2), ${o.imageKeys[0]}, ${o.imageKeys}, ${o.live})
        ON CONFLICT (site_key, product_id) DO UPDATE SET title = EXCLUDED.title, price_usd = EXCLUDED.price_usd, image_key = EXCLUDED.image_key, image_keys = EXCLUDED.image_keys, live = EXCLUDED.live`
    },
    async usesPicture(key) {
      const [r] = await db.$queryRaw<{ used: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM vs11_site WHERE logo_key = ${key}) OR EXISTS (SELECT 1 FROM vs11_offer WHERE image_key = ${key} OR ${key} = ANY(image_keys)) AS used`
      return r.used
    },
  }
}
