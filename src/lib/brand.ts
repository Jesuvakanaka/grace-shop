// ZP-975: the name and logo a shop's screens show. VYRA's own on a single-shop server (today's Grace Shop); on a server
// with several businesses, the site's or business's own. Pure; safe on the client and server. Server code asks
// currentBrand() (./business-context), client components useBrand() (src/components/BrandProvider.tsx).

import type { SiteColours } from './websites/colours'

export interface Brand {
  name: string
  tagline: string
  /** Picture key of the logo in the business's own photo storage; without one the screens show the name and its first letter. */
  logoKey?: string | null
  /** What the shop sells. Fashion (the default, and VYRA) speaks of looks and pieces; any other shop of products. */
  sells?: Sells
  /** How the website is laid out. Immersive (the default, and VYRA): one full screen for each product. Technology: a shop to search in. Classic: a shop to look through. */
  design?: Design
  /** A website's own colours. Without them: the app's green and cream. */
  colours?: SiteColours
  /** The owner is trying these looks; they are not saved and customers do not see them (src/lib/websites/look.ts). */
  trying?: true
  /** The website is private: only its owner sees it. */
  notOpen?: true
  /** The website has a page about paying and exchanges. */
  terms?: true
}
export type Sells = 'fashion' | 'other'
export const DESIGNS = ['immersive', 'technology', 'classic'] as const
export type Design = (typeof DESIGNS)[number]

export const VYRA_BRAND: Brand = Object.freeze({ name: 'VYRA', tagline: 'Wear different.' })

export const isTechnology = (brand: Pick<Brand, 'design'> | null | undefined): boolean => brand?.design === 'technology'
export const isClassic = (brand: Pick<Brand, 'design'> | null | undefined): boolean => brand?.design === 'classic'
/** Ordinary pages with a header (src/components/storefront/catalogue), and not the full-screen feed. */
export const hasPages = (brand: Pick<Brand, 'design'> | null | undefined): boolean => isTechnology(brand) || isClassic(brand)
/** A search page: on every website but VYRA's own, which shows one product at a time and has none (ZP-982). */
export const hasSearch = (brand: Pick<Brand, 'design' | 'sells' | 'name'> | null | undefined): boolean =>
  !!brand && (brand.sells === 'other' || hasPages(brand) || brand.name !== VYRA_BRAND.name)

/** VYRA keeps its drawn wordmark, mark and icons (public/brand). */
export const isVyra = (brand: Brand): boolean => brand.name === VYRA_BRAND.name

/** The tab title of the shop's front page. */
export function brandTitle(brand: Brand): string {
  if (isVyra(brand)) return 'VYRA – Wear Different.'
  return brand.tagline ? `${brand.name} – ${brand.tagline}` : brand.name
}

const WHOLE: Record<string, string> = {
  'See sizes, fabric, how to buy and reviews.': 'See the details, how to buy and reviews.',
  'New pieces arrive often. Come and try them on, or ask us on WhatsApp.': 'New products arrive often. Come and see them, or ask us on WhatsApp.',
  'New pieces arrive often. Come and try them on.': 'New products arrive often. Come and see them.',
  'Fit, fabric, where you wore it…': 'Quality, how well it works, how you use it…',
  'Try it on:': 'See it in store:',
}

/** One of the app's own fashion texts, in the shop's words. Never pass what an owner typed. */
export function shopWords(brand: Brand, text: string): string {
  if (brand.sells !== 'other') return text
  return WHOLE[text] ?? text.replace(/(?<!Take a )\b(look|piece)(s?)\b/gi, (_, w: string, s: string) => (w[0] === w[0].toUpperCase() ? 'Product' : 'product') + s)
}

/** The first letter of the name, for a shop with no logo. */
export const brandInitial = (brand: Brand): string => (Array.from(brand.name.trim())[0] ?? '?').toUpperCase()

/** Draws the shop's icon (src/app/api/public/brand-icon); the app's own icon files are sent here for a shop that is not VYRA. */
export const BRAND_ICON_PATH = '/api/public/brand-icon'
export const BRAND_ICON_FILES = /^\/(?:icon\.svg|apple-icon\.png|favicon\.ico)$/
