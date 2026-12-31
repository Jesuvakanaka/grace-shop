// ZP-1331: checks the owner sets for a category. A product of that category goes on a website only when it has them.
// The price and the photos are the ones that website shows, so one website can be ready while another is not.
// They are asked when a product is put on show or changed there; a product already on show is not taken off.
import type { Prisma, PrismaClient } from '@prisma/client'
import { splitOptions } from '@/lib/storefront/product-enquiry'
import { readSpecs } from '@/lib/storefront-model/specs'
import { WebsiteError } from '@/lib/website/error'

/** For the owner's screen, in the order shown. */
export const CATEGORY_CHECKS = {
  description: 'A description',
  sizes: 'Sizes',
  colours: 'Colours',
  price: 'A price customers can see',
  twoPhotos: 'At least two photos',
  brandModel: 'The brand and model',
} as const
export type CategoryCheck = keyof typeof CATEGORY_CHECKS
/** As said in a sentence: "Dresses must have sizes and a description". */
const WORDS: Record<CategoryCheck, string> = { description: 'a description', sizes: 'sizes', colours: 'colours', price: 'a price customers can see', twoPhotos: 'at least two photos', brandModel: 'the brand and model' }

export const isCategoryCheck = (v: unknown): v is CategoryCheck => typeof v === 'string' && Object.hasOwn(CATEGORY_CHECKS, v)
/** What is kept: only known checks, each once, in the order shown. */
export const readChecks = (v: unknown): CategoryCheck[] => (Array.isArray(v) ? (Object.keys(CATEGORY_CHECKS) as CategoryCheck[]).filter((k) => v.includes(k)) : [])

export interface CheckedFacts { description: string | null; sizes: string | null; colours: string | null; specs: unknown }
export interface CheckedOffer { priceUsd: number | null; imageKeys: readonly string[] }

/** Which of the category's checks this product does not meet on this website. Pure. */
export function missingChecks(must: readonly CategoryCheck[], p: CheckedFacts, offer: CheckedOffer): CategoryCheck[] {
  const specs = readSpecs(p.specs)
  const has: Record<CategoryCheck, boolean> = {
    description: !!p.description?.trim(),
    sizes: splitOptions(p.sizes).length > 0,
    colours: splitOptions(p.colours).length > 0,
    price: offer.priceUsd !== null && offer.priceUsd > 0,
    twoPhotos: offer.imageKeys.length >= 2,
    brandModel: !!specs?.brand && !!specs.model,
  }
  return must.filter((k) => !has[k])
}

const joined = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)
/** "Dresses must have sizes and a description before a website shows them. Add them first." */
export const missingWords = (category: string, missing: readonly CategoryCheck[]): string =>
  `${category} must have ${joined(missing.map((k) => WORDS[k]))} before a website shows them. Add ${missing.length === 1 && missing[0] !== 'sizes' && missing[0] !== 'colours' && missing[0] !== 'twoPhotos' ? 'it' : 'them'} first.`

type Db = PrismaClient | Prisma.TransactionClient
/** Refuses, in plain words, to put on show a product that does not have what its category asks for. */
export async function needCategoryChecks(db: Db, productId: number, offer: CheckedOffer): Promise<void> {
  const p = await db.product.findUnique({ where: { id: productId }, select: { publicDescription: true, sizes: true, colours: true, specs: true, category: { select: { name: true, mustHave: true } } } })
  const must = readChecks(p?.category?.mustHave)
  if (!p?.category || !must.length) return
  const missing = missingChecks(must, { description: p.publicDescription, sizes: p.sizes, colours: p.colours, specs: p.specs }, offer)
  if (missing.length) throw new WebsiteError(409, missingWords(p.category.name, missing), { missingChecks: missing })
}
