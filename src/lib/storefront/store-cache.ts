// Multi-store: cached storefront reads, one entry per store. Server only.
// A cache entry is filled outside any request, so the read inside it can't see which store the request is for. Each
// cached read therefore takes the store as its first argument (part of the cache key) and runs inside runAsShop, and
// the wrapper the pages call finds the store first (src/lib/shop-key.ts resolveShopKey).
import { unstable_cache } from 'next/cache'
import { resolveShopKey, runAsShop } from '@/lib/shop-key'

type Options = { tags?: string[]; revalidate?: number | false }

/** unstable_cache, keyed per store. Same call shape, so it drops in where unstable_cache was used. */
export function cachePerStore<T extends (...args: never[]) => Promise<unknown>>(fn: T, keyParts: string[], options: Options): T {
  const cached = unstable_cache(
    (store: string, ...args: Parameters<T>) => runAsShop(store, () => fn(...args)),
    ['store', ...keyParts],
    options,
  )
  return (async (...args: Parameters<T>) => cached(await resolveShopKey(), ...args)) as unknown as T
}
