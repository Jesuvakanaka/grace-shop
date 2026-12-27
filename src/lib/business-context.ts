// ZP-975: which business the current request or job works for, when one server runs several businesses
// (GRACE_MULTI_BUSINESS=true). Each business has its own database and its own photo folder or bucket.
//
// Off (the default, and today's Grace Shop): currentBusiness() is null and nothing changes.
// On: the server puts the business, chosen from the request's registered address, into an AsyncLocalStorage under the
// global symbol below before the app sees the request. Work with no business throws; it never falls back to a shop.
// No Node imports here, so any module may use it.

export interface Business {
  id: string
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

/** Prefix for the key of anything kept in memory; '' on a single-shop server. */
export function businessScope(): string {
  const b = currentBusiness()
  return b ? `${b.id}|` : ''
}
