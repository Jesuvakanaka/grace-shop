// ZP-975: what customers will see of a product that is not saved yet, on one website. The same rules the website uses for
// names, prices, sizes, details and tags, over what is typed in the form. Pure; safe in the browser.
import { getAvailability } from '@/lib/storefront-model/rules'
import { nameWithSizes, specRows, type ProductSpecs } from '@/lib/storefront-model/specs'
import { feedBadge, type FeedBadge } from '@/lib/storefront/feed'
import { splitOptions } from '@/lib/storefront/product-enquiry'
import { finishedView, priceDiffs, priceSpan, type FinishedPair, type VariantCount } from './variants'

export interface PreviewInput {
  name: string
  imageKeys: string[]
  /** Null: nothing usable is typed yet. */
  priceUsd: number | null
  hidePrice: boolean
  quantity: number | null
  category: string
  description: string
  sizes: string
  /** Absent: a caller from before colours were on the form. */
  colours?: string
  specs: ProductSpecs | null
  isNew: boolean
  /** ZP-981: what the owner marked as finished, and the counts and price differences by size and colour. Absent: none. */
  sizesOut?: string[]
  coloursOut?: string[]
  variants?: VariantCount[]
}
/** What a website shows differently, when the owner gave it its own. */
export interface OwnOffer { title: string | null; price: { usd: number | null } | null; imageKeys: string[] | null }
export interface Preview {
  name: string
  category: string
  imageKeys: string[]
  priceUsd: number | null
  askForPrice: boolean
  badge: FeedBadge | null
  sizes: string[]
  colours: string[]
  details: { label: string; value: string }[]
  description: string
  soldOut: boolean
  /** Crossed out for customers. A pair: finished only once the other one is chosen, so the preview names it. */
  sizesOut: string[]
  coloursOut: string[]
  pairsOut: FinishedPair[]
  /** The price is where it begins: a size or colour costs more or less. */
  priceFrom: boolean
}

export function previewOf(p: PreviewInput, sells: 'fashion' | 'other', own?: OwnOffer): Preview {
  const price = own?.price ? own.price.usd : p.priceUsd
  const askForPrice = own?.price ? own.price.usd === null : p.hidePrice
  const name = (own?.title ?? p.name).trim()
  const sizes = splitOptions(p.sizes), colours = splitOptions(p.colours ?? '')
  const out = finishedView(sizes, colours, p.sizesOut ?? [], p.coloursOut ?? [], p.variants ?? [])
  const availability = out.nothingLeft ? 'SOLD_OUT' : p.quantity === null ? 'IN_STOCK' : getAvailability(p.quantity)
  const span = askForPrice ? null : priceSpan({ priceUsd: price, sizes, colours, priceDiffs: priceDiffs(p.variants ?? []), ...out })
  return {
    name: name && nameWithSizes(name, p.specs),
    category: p.category.trim(),
    imageKeys: own?.imageKeys?.length ? own.imageKeys : p.imageKeys,
    priceUsd: askForPrice ? null : (span?.from ?? price),
    priceFrom: !!span && span.from !== span.to,
    askForPrice,
    badge: feedBadge({ availability, isNew: p.isNew }, { sells }),
    sizes,
    colours,
    sizesOut: out.sizesOut,
    coloursOut: out.coloursOut,
    pairsOut: out.pairsOut,
    details: specRows(p.specs),
    description: p.description.trim(),
    soldOut: availability === 'SOLD_OUT',
  }
}
