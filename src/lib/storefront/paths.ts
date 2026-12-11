// ZP-487: storefront links on both front doors. Pure; safe on the client and server.
//
// The storefront pages live under src/app/site/**. On the admin/UAT host they
// are served at /site/... ; on a storefront host (GRACE_STOREFRONT_HOSTS) the
// proxy rewrites clean paths onto them (src/lib/host-routing.ts). Every
// internal storefront link is therefore written as a clean path from
// SITE_ROUTES and passed through sitePath(base, path), with `base` from
// getSiteBase() (server, ./site-base.ts) or useSiteBase() (client components).
import { classifyHost, STOREFRONT_PREFIX, type HostRoutingConfig } from '@/lib/host-routing'

/**
 * "/site" on the admin/UAT host, "" on a storefront host, plus "/<store>" on a store's pages (multi-store):
 * "/grace" or "/site/grace". The VYRA main page has no store part.
 */
export type SiteBase = string

/** True for a base on the admin/UAT host ("/site", "/site/<store>"). */
export function isAdminBase(base: SiteBase): boolean {
  return base === STOREFRONT_PREFIX || base.startsWith(`${STOREFRONT_PREFIX}/`)
}

/** The base of a store's pages for a host base ("" or "/site"). */
export function storeBase(hostBase: SiteBase, store: string | null | undefined): SiteBase {
  const root = isAdminBase(hostBase) ? STOREFRONT_PREFIX : ''
  return store ? `${root}/${store}` : root
}

/** The clean storefront paths. Page builders link to these (through sitePath). */
export const SITE_ROUTES = {
  home: '/',
  shop: '/shop',
  collections: '/collections',
  collection: (slug: string) => `/collections/${encodeURIComponent(slug)}`,
  newArrivals: '/new',
  about: '/about',
  visit: '/visit',
  privacy: '/privacy',
  product: (slug: string) => `/p/${encodeURIComponent(slug)}`,
  /** ZP-508: the one-time customer review form. */
  review: (token: string) => `/review/${encodeURIComponent(token)}`,
} as const

/** The site base for a request's Host header. */
export function siteBaseForHost(host: string | null | undefined, config: HostRoutingConfig, store?: string | null): SiteBase {
  return storeBase(classifyHost(host, config) === 'storefront' ? '' : STOREFRONT_PREFIX, store)
}

/** Absolute URLs, protocol-relative URLs, mailto:/tel: and in-page "#" links. */
const NOT_A_SITE_PATH = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i

/**
 * A clean storefront path ("/shop", "/", "/p/x?y#z") as a link for this host.
 * Links that are not site paths (https://wa.me/..., mailto:, "#main") are
 * returned unchanged. An already internal "/site/..." path is never
 * prefixed twice (and loses the prefix on the storefront host).
 */
export function sitePath(base: SiteBase, path: string): string {
  if (NOT_A_SITE_PATH.test(path)) return path
  let p = path.startsWith('/') ? path : `/${path}`
  const end = p.search(/[?#]/)
  let pathname = end === -1 ? p : p.slice(0, end)
  const suffix = end === -1 ? '' : p.slice(end)
  if (pathname === STOREFRONT_PREFIX || pathname.startsWith(`${STOREFRONT_PREFIX}/`)) {
    pathname = pathname.slice(STOREFRONT_PREFIX.length) || '/'
  }
  p = pathname
  if (base === '') return `${p}${suffix}`
  return `${base}${p === '/' ? '' : p}${suffix}`
}

/** The store of a base ("/grace", "/site/grace"), or null on the main page. */
export function storeOfBase(base: SiteBase): string | null {
  const rest = isAdminBase(base) ? base.slice(STOREFRONT_PREFIX.length) : base
  const store = rest.split('/')[1]
  return store ? store : null
}

/** A public API path with the page's store, for calls the browser makes without a Referer (src/proxy.ts). */
export function withStoreParam(path: string, base: SiteBase): string {
  const store = storeOfBase(base)
  if (!store) return path
  return `${path}${path.includes('?') ? '&' : '?'}store=${encodeURIComponent(store)}`
}
