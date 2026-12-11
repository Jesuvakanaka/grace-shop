// Multi-store: the VYRA main page shows every LIVE store's pieces together. Server only.
// Each store's pieces come from that store's own cached catalogue (read inside runAsShop), so the main page shows
// exactly what the store's own pages show: published pieces in published categories, nothing private.
import prisma from '@/lib/db'
import { runAsShop } from '@/lib/shop-key'
import { listStores, type StoreSummary } from '@/lib/stores'
import { getPublicSiteSettings } from '@/lib/site-settings/public'
import { listPublishedProducts, type PublicProduct } from './index'
import { MAX_PAGE_SIZE } from './listing'

export type MarketplaceStore = { key: string; name: string; tagline: string | null; pieces: number }
export type MarketplaceItem = { store: { key: string; name: string }; product: PublicProduct }
export type Marketplace = { stores: MarketplaceStore[]; items: MarketplaceItem[] }

/** How many pieces the main page shows. */
export const MARKETPLACE_LIMIT = 96

/** Round-robin across stores (each newest first), so one big store never fills the page. Pure. */
export function interleave<T>(lists: T[][], limit: number): T[] {
  const out: T[] = []
  for (let i = 0; out.length < limit; i += 1) {
    let any = false
    for (const list of lists) {
      if (i < list.length) {
        any = true
        out.push(list[i])
        if (out.length >= limit) break
      }
    }
    if (!any) break
  }
  return out
}

async function storeShelf(store: StoreSummary) {
  return runAsShop(store.key, async () => {
    const [page, settings] = await Promise.all([
      listPublishedProducts({ sort: 'newest', page: 1, pageSize: MAX_PAGE_SIZE }),
      getPublicSiteSettings(),
    ])
    return { store, items: page.items, total: page.total, tagline: settings.home.heroSubline || null }
  })
}

export async function loadMarketplace(): Promise<Marketplace> {
  const live = await listStores(prisma, { status: ['LIVE'] })
  // A store whose catalogue can't be read is left out rather than taking the main page down.
  const shelves = (await Promise.allSettled(live.map(storeShelf)))
    .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof storeShelf>>> => r.status === 'fulfilled')
    .map((r) => r.value)
  return {
    stores: shelves.map((s) => ({ key: s.store.key, name: s.store.name, tagline: s.tagline, pieces: s.total })),
    items: interleave(
      shelves.map((s) => s.items.map((product) => ({ store: { key: s.store.key, name: s.store.name }, product }))),
      MARKETPLACE_LIMIT,
    ),
  }
}
