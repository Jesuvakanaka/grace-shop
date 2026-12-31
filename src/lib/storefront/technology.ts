// ZP-1673: what the Technology design shows, worked out from the website's own published products. Pure; safe on the
// client and server.
import type { Brand } from '@/lib/brand'
import { ASK_FOR_PRICE, formatCardPriceUsd, formatPriceUsd } from '@/components/storefront/product'
import { CONDITIONS, sizeLabel } from '@/lib/storefront-model/specs'
import type { PublicCategory, PublicImage, PublicProduct } from './dto'
import { feedBadge } from './feed'
import { SITE_ROUTES, sitePath, type SiteBase } from './paths'
import { EMPTY_SEARCH, searchString } from './search'

type Picture = { src: string; srcSet: string; alt: string } | null
/** Only what a card shows goes to the phone. */
export type ProductCardData = { slug: string; name: string; href: string; price: string; badge: string | null; facts: string; image: Picture }

const key = (s: string | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
const picture = (i: PublicImage | null | undefined): Picture => (i ? { src: i.url, srcSet: i.srcSet, alt: '' } : null)
const soldOut = (p: PublicProduct) => p.availability === 'SOLD_OUT'

export function cardOf(p: PublicProduct, base: SiteBase, brand: Pick<Brand, 'sells'>, asked?: { from: number; to: number }): ProductCardData {
  return {
    slug: p.slug,
    name: p.name,
    href: sitePath(base, SITE_ROUTES.product(p.slug)),
    price: formatCardPriceUsd(p, asked) ?? ASK_FOR_PRICE,
    badge: feedBadge(p, brand)?.label ?? null,
    facts: [p.specs?.condition && CONDITIONS[p.specs.condition], p.specs?.warranty && `Warranty: ${p.specs.warranty}`].filter((x): x is string => !!x).join(' · '),
    image: picture(p.images[0]),
  }
}

export type CategoryTile = { slug: string; name: string; count: number; image: Picture }
/** The categories that have something in them, in the owner's order, each with its own picture or its newest product's. */
export function categoryTiles(categories: readonly PublicCategory[], products: readonly PublicProduct[]): CategoryTile[] {
  return categories.flatMap((c) => {
    const inside = products.filter((p) => p.category.slug === c.slug)
    const first = inside.find((p) => !soldOut(p) && p.images.length) ?? inside.find((p) => p.images.length)
    return inside.length ? [{ slug: c.slug, name: c.name, count: inside.length, image: picture(c.heroImage ?? first?.images[0]) }] : []
  })
}

export type BrandLink = { label: string; count: number; search: string }
/** The brands on sale, most products first. One brand is nothing to choose from, so then there are none. */
export function brandLinks(products: readonly PublicProduct[], max = 12): BrandLink[] {
  const found = new Map<string, BrandLink>()
  for (const p of products) {
    const k = key(p.specs?.brand)
    if (!k) continue
    const b = found.get(k) ?? { label: p.specs!.brand!, count: 0, search: searchString({ ...EMPTY_SEARCH, brand: [k] }) }
    found.set(k, { ...b, count: b.count + 1 })
  }
  const list = [...found.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en', { numeric: true }))
  return list.length > 1 ? list.slice(0, max) : []
}

/** Newest first, with what can be bought before what is sold out. `products` is newest first. */
export const newestOnSale = (products: readonly PublicProduct[], max: number): PublicProduct[] => [...products.filter((p) => !soldOut(p)), ...products.filter(soldOut)].slice(0, max)

export type Version = { slug: string; label: string; price: string; soldOut: boolean; current: boolean }
const sizes = (p: PublicProduct) => [p.specs?.ramGb && sizeLabel(p.specs.ramGb), p.specs?.storageGb && sizeLabel(p.specs.storageGb)].filter(Boolean).join(' / ')
/** The same model in its other sizes and conditions, this one included, smallest first. Empty when there is no other. */
export function versionsOf(products: readonly PublicProduct[], product: PublicProduct): Version[] {
  const model = key(product.specs?.model)
  if (!model) return []
  const same = products.filter((p) => p.slug === product.slug || (key(p.specs?.model) === model && key(p.specs?.brand) === key(product.specs?.brand)))
  if (same.length < 2) return []
  const conditions = new Set(same.map((p) => p.specs?.condition))
  const labels = same.map((p) => [sizes(p), conditions.size > 1 && p.specs?.condition ? CONDITIONS[p.specs.condition] : ''].filter(Boolean).join(', '))
  const rank = (p: PublicProduct) => (p.specs?.storageGb ?? 0) * 1000 + (p.specs?.ramGb ?? 0)
  return same
    .map((p, i) => ({
      p,
      // Two that differ in nothing written down are told apart by their colour, else by their name.
      label: labels[i] && labels.filter((l) => l === labels[i]).length === 1 ? labels[i] : [labels[i], p.colours?.trim() || p.name].filter(Boolean).join(', '),
    }))
    .sort((a, b) => rank(a.p) - rank(b.p) || (b.p.priceUsd ?? 0) - (a.p.priceUsd ?? 0))
    .map(({ p, label }) => ({ slug: p.slug, label, price: formatPriceUsd(p.priceUsd) ?? ASK_FOR_PRICE, soldOut: soldOut(p), current: p.slug === product.slug }))
}

/** Others that can be bought: the same category first, nearest in price first. The versions above are not repeated. */
export function similarTo(products: readonly PublicProduct[], product: PublicProduct, versions: readonly Version[], max = 4): PublicProduct[] {
  const known = new Set([product.slug, ...versions.map((v) => v.slug)])
  const away = (p: PublicProduct) => (p.priceUsd === null || product.priceUsd === null ? Infinity : Math.abs(p.priceUsd - product.priceUsd))
  const other = (p: PublicProduct) => Number(p.category.slug !== product.category.slug)
  return products
    .filter((p) => !known.has(p.slug) && !soldOut(p))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => other(a.p) - other(b.p) || (away(a.p) === away(b.p) ? 0 : away(a.p) - away(b.p)) || a.i - b.i)
    .slice(0, max)
    .map((x) => x.p)
}
