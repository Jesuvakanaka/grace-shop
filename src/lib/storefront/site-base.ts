// ZP-487: the storefront link base for the current request. Server only
// (reads the request headers, so the calling route renders dynamically).
import { headers } from 'next/headers'
import { hostRoutingConfigFromEnv } from '@/lib/host-routing'
import { isShopKey, STORE_HEADER } from '@/lib/shop-key'
import { siteBaseForHost, type SiteBase } from './paths'

/**
 * "/site" on the admin/UAT host, "" on a storefront host. Uses the same Host
 * header and GRACE_STOREFRONT_HOSTS config as src/proxy.ts, so links always
 * match how the request was routed.
 */
export async function getSiteBase(): Promise<SiteBase> {
  const h = await headers()
  // Multi-store: on a store's pages the proxy names the store (src/proxy.ts), and every link gets its address.
  const store = h.get(STORE_HEADER)
  return siteBaseForHost(h.get('host'), hostRoutingConfigFromEnv(), isShopKey(store) ? store : null)
}

/** The store of this storefront request (named by the proxy), or null on the VYRA main page. */
export async function getRequestStore(): Promise<string | null> {
  const store = (await headers()).get(STORE_HEADER)
  return isShopKey(store) ? store : null
}
