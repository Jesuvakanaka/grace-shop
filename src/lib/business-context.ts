// ZP-975: which business the current request or job works for, when one server runs several businesses
// (GRACE_MULTI_BUSINESS=true). Each business has its own database and its own photo folder or bucket.
//
// Off (the default, and today's Grace Shop): currentBusiness() is null and nothing changes.
// On: the server puts the business, chosen from the request's registered address, into an AsyncLocalStorage under the
// global symbol below before the app sees the request. Work with no business throws; it never falls back to a shop.
// No Node imports here, so any module may use it.

import { VYRA_BRAND, type Brand } from './brand'
import type { SiteSettingsData } from './site-settings/schema'

/** What one site shows for one product. A product with no live offer is not on that site. Stock stays on the product. */
export interface SiteOffer {
  productId: number
  title: string
  /** Null shows "Ask for the price". */
  priceUsd: number | null
  imageKeys: string[]
  live: boolean
}

/** One of a business's websites. Its products come from the business's one catalogue and one stock count. */
export interface Site {
  id: string
  brand: Brand
  /** Website settings that differ from the business's own, e.g. the WhatsApp number. */
  settings?: Partial<SiteSettingsData>
  /** The site's offers, read fresh on every call. Where they are stored is decided by the server that runs the app. */
  offers(): Promise<SiteOffer[]>
}

/** A website as its owner sees and edits it in the back office. */
export interface Website {
  id: string
  /** Its web address, e.g. shop.example. Set when the website is made, not edited here. */
  host: string
  name: string
  tagline: string
  logoKey: string | null
  /** Null when the number is the business's own (wholeCatalogue). */
  whatsappNumber: string | null
  /** The business's only website: it shows the catalogue as it is, and has no offers of its own. */
  wholeCatalogue: boolean
}
export type WebsitePatch = Partial<Pick<Website, 'name' | 'tagline' | 'logoKey' | 'whatsappNumber'>>

/** Where a business keeps its websites. The server that runs the app supplies it, so src/ does not fix the storage. */
export interface WebsiteStore {
  list(): Promise<Website[]>
  save(siteId: string, patch: WebsitePatch): Promise<void>
  offers(siteId: string): Promise<SiteOffer[]>
  saveOffer(siteId: string, offer: SiteOffer): Promise<void>
  /** True while a logo or an offer, live or not, uses this picture. */
  usesPicture(key: string): Promise<boolean>
}

export interface Business {
  id: string
  /** The business's own name and logo: its back office, and its website when `site` is not set. */
  brand: Brand
  /** The website the request came to; not set in the back office, or when the business has only one website. */
  site?: Site
  /** The business's websites, for the owner's screens. */
  websites?: WebsiteStore
  databaseUrl: string
  /** Local photo folder (GRACE_IMAGE_STORAGE=local) or bucket (gcs). The one the driver needs must be set. */
  imageDir?: string
  imageBucket?: string
  storefrontHosts: string[]
  adminHosts: string[]
}

export const BUSINESS_STORE = Symbol.for('vyra.business')

export function multiBusiness(): boolean {
  return process.env.GRACE_MULTI_BUSINESS === 'true'
}

/** The business being served; null when this server runs a single shop. Throws when it should be known and is not. */
export function currentBusiness(): Business | null {
  if (!multiBusiness()) return null
  const store = (globalThis as Record<symbol, unknown>)[BUSINESS_STORE] as { getStore(): Business | undefined } | undefined
  const business = store?.getStore()
  if (!business) throw new Error('No business is set for this work.')
  return business
}

/** The website being served, when the business has several; null otherwise and in the back office. */
export function currentSite(): Site | null {
  return currentBusiness()?.site ?? null
}

/** The name and logo to show. Server only: in the browser use useBrand(). */
export function currentBrand(): Brand {
  const b = currentBusiness()
  return b ? (b.site?.brand ?? b.brand) : VYRA_BRAND
}

/** Prefix for the key of anything kept in memory; '' on a single-shop server. */
export function businessScope(): string {
  const b = currentBusiness()
  return b ? `${b.id}|` : ''
}

/** As businessScope(), and apart for each website of the business: for anything a shopper sees. */
export function siteScope(): string {
  const b = currentBusiness()
  return b ? `${b.id}|${b.site ? `${b.site.id}|` : ''}` : ''
}
