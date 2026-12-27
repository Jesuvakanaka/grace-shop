// ZP-975: the name and logo a shop's screens show. VYRA's own on a single-shop server (today's Grace Shop); on a server
// with several businesses, the site's or business's own. Pure; safe on the client and server. Server code asks
// currentBrand() (./business-context), client components useBrand() (src/components/BrandProvider.tsx).

export interface Brand {
  name: string
  tagline: string
  /** Picture key of the logo in the business's own photo storage; without one the screens show the name and its first letter. */
  logoKey?: string | null
}

export const VYRA_BRAND: Brand = Object.freeze({ name: 'VYRA', tagline: 'Wear different.' })

/** VYRA keeps its drawn wordmark, mark and icons (public/brand). */
export const isVyra = (brand: Brand): boolean => brand.name === VYRA_BRAND.name

/** The tab title of the shop's front page. */
export function brandTitle(brand: Brand): string {
  if (isVyra(brand)) return 'VYRA – Wear Different.'
  return brand.tagline ? `${brand.name} – ${brand.tagline}` : brand.name
}

/** The first letter of the name, for a shop with no logo. */
export const brandInitial = (brand: Brand): string => (Array.from(brand.name.trim())[0] ?? '?').toUpperCase()

/** Draws the shop's icon (src/app/api/public/brand-icon); the app's own icon files are sent here for a shop that is not VYRA. */
export const BRAND_ICON_PATH = '/api/public/brand-icon'
export const BRAND_ICON_FILES = /^\/(?:icon\.svg|apple-icon\.png|favicon\.ico)$/
