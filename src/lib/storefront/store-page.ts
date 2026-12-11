// Multi-store: which store a storefront page at /<store>/... may show. Server only.
import { cache } from 'react'
import { getStore, type StoreSummary } from '@/lib/stores'
import { getRequestStore, getSiteBase } from './site-base'
import { isAdminBase } from './paths'

/**
 * The store for a page, or null (the page is a 404):
 * - the URL's store must be the one the proxy named on the request (they come from the same path);
 * - LIVE stores show to everyone, DRAFT ones only on the admin host (the owner's preview), PAUSED ones to no one.
 * Read once per request (React cache).
 */
export const storeForPage = cache(async (store: string): Promise<StoreSummary | null> => {
  const [named, base] = await Promise.all([getRequestStore(), getSiteBase()])
  if (named !== store) return null
  const found = await getStore(store)
  if (!found) return null
  if (found.status === 'LIVE') return found
  if (found.status === 'DRAFT' && isAdminBase(base)) return found
  return null
})
