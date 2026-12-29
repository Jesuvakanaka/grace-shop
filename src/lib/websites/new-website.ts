// ZP-1674: one more website for a business. Its only website shows the catalogue as it is; from the second on, each website
// has a list of its own, so the first one gets a list of exactly what it showed until now. Server only.
import type { Prisma, PrismaClient } from '@prisma/client'
import { compareGalleryImages, publicPriceUsd } from '@/lib/storefront-model'
import { writeOffer } from './store'

export interface NewWebsite { id: string; name: string; tagline?: string; sells: 'fashion' | 'other' }

async function giveOwnList(tx: Prisma.TransactionClient, websiteId: string): Promise<number> {
  const products = await tx.product.findMany({ where: { published: true }, include: { images: true } })
  for (const p of products) {
    await writeOffer(tx, websiteId, { productId: p.id, title: p.publicName ?? p.productName, priceUsd: publicPriceUsd(p), imageKeys: [...p.images].sort(compareGalleryImages).map((i) => i.imageKey), live: true }, 'set-up')
  }
  await tx.website.update({ where: { id: websiteId }, data: { wholeCatalogue: false, updatedBy: 'set-up' } })
  return products.length
}

export async function addWebsite(db: PrismaClient, w: NewWebsite): Promise<{ made: boolean; kept: number }> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(975, 1)` // no product is added in between
    const there = await tx.website.findMany({ orderBy: { sortOrder: 'asc' } })
    if (there.some((x) => x.id === w.id)) return { made: false, kept: 0 }
    let kept = 0
    for (const x of there.filter((x) => x.wholeCatalogue)) kept += await giveOwnList(tx, x.id)
    await tx.website.create({ data: {
      id: w.id, name: w.name.trim(), tagline: w.tagline?.trim() ?? '', sells: w.sells === 'other' ? 'OTHER' : 'FASHION', design: w.sells === 'other' ? 'TECHNOLOGY' : 'IMMERSIVE',
      wholeCatalogue: !there.length, sortOrder: Math.max(-1, ...there.map((x) => x.sortOrder)) + 1, updatedBy: 'set-up',
    } })
    return { made: true, kept }
  }, { timeout: 120_000 })
}
