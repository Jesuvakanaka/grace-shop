// ZP-975: what customers will see of a product that is not saved yet, on one website. The same rules the website uses for
// names, prices, sizes, details and tags, over what is typed in the form. Pure; safe in the browser.
import { getAvailability } from '@/lib/storefront-model/rules'
import { nameWithSizes, specRows, type ProductSpecs } from '@/lib/storefront-model/specs'
import { feedBadge, type FeedBadge } from '@/lib/storefront/feed'
import { splitOptions } from '@/lib/storefront/product-enquiry'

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
}

export function previewOf(p: PreviewInput, sells: 'fashion' | 'other', own?: OwnOffer): Preview {
  const price = own?.price ? own.price.usd : p.priceUsd
  const askForPrice = own?.price ? own.price.usd === null : p.hidePrice
  const name = (own?.title ?? p.name).trim()
  const availability = p.quantity === null ? 'IN_STOCK' : getAvailability(p.quantity)
  return {
    name: name && nameWithSizes(name, p.specs),
    category: p.category.trim(),
    imageKeys: own?.imageKeys?.length ? own.imageKeys : p.imageKeys,
    priceUsd: askForPrice ? null : price,
    askForPrice,
    badge: feedBadge({ availability, isNew: p.isNew }, { sells }),
    sizes: splitOptions(p.sizes),
    colours: splitOptions(p.colours ?? ''),
    details: specRows(p.specs),
    description: p.description.trim(),
    soldOut: availability === 'SOLD_OUT',
  }
}
