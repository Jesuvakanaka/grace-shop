// ZP-975: checks for what an owner types about a website and its products. Pure; used by the screens and the API.
import { checkCountsShape, type VariantCount } from './variants'
import { normalizePhone } from '@/lib/marketing/consent'
import { DESIGNS, type Design } from '@/lib/brand'
import type { SiteOffer, WebsitePatch } from '@/lib/business-context'
import { checkCharacters, validateSiteSettingsInput, type FieldErrors } from '@/lib/site-settings/validate'
import { isCondition, isRam, isStorage, SPEC_KEYS, SPEC_TEXT_MAX, type ProductSpecs } from '@/lib/storefront-model/specs'
import { isValidImageKey } from '@/lib/storage/keys'
import { CATEGORY_NAME_MAX, GALLERY_MAX_IMAGES, PUBLIC_DESCRIPTION_MAX, PUBLIC_NAME_MAX, SHORT_TEXT_MAX } from '@/lib/website/labels'
import { isBackground, isColour } from './colours'

export const SITE_NAME_MAX = 40
export const SITE_TAGLINE_MAX = 80
export const SITE_TERMS_MAX = 2000
export const OFFER_PRICE_MAX = 1_000_000
export const ITEM_NUMBER_MAX = 40
export const STOCK_MAX = 1_000_000

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors }
type Body = Record<string, unknown>

const isBody = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v)

function line(v: unknown, max: number, required: string | null, multiline = false): { value: string } | { error: string } {
  if (typeof v !== 'string') return { error: 'Must be text.' }
  const c = checkCharacters(v, multiline)
  if ('error' in c) return { error: c.error }
  const value = c.value.trim()
  if (!value && required) return { error: required }
  return value.length > max ? { error: `At most ${max} characters.` } : { value }
}

function result<T>(body: Body, allowed: readonly string[], errors: FieldErrors, value: T): Checked<T> {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) errors[k] = 'Unknown field.'
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value }
}

/** Only the fields that are sent are checked and changed. */
export function checkWebsitePatch(body: unknown): Checked<WebsitePatch> {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the website details.' } }
  const errors: FieldErrors = {}
  const value: WebsitePatch = {}
  if ('name' in body) {
    const r = line(body.name, SITE_NAME_MAX, 'Give the website a name.')
    if ('error' in r) errors.name = r.error
    // The app shows VYRA's own drawings for this name (src/lib/brand.ts).
    else if (r.value.toLowerCase() === 'vyra') errors.name = 'This name is taken. Choose another.'
    else value.name = r.value
  }
  if ('tagline' in body) {
    const r = line(body.tagline, SITE_TAGLINE_MAX, null)
    if ('error' in r) errors.tagline = r.error
    else value.tagline = r.value
  }
  if ('terms' in body) {
    const r = line(body.terms, SITE_TERMS_MAX, null, true)
    if ('error' in r) errors.terms = r.error
    else value.terms = r.value
  }
  if ('logoKey' in body) {
    if (body.logoKey === null || isValidImageKey(body.logoKey)) value.logoKey = body.logoKey
    else errors.logoKey = 'Upload the logo again.'
  }
  if ('whatsappNumber' in body) {
    const r = validateSiteSettingsInput({ whatsappNumber: normalizePhone(body.whatsappNumber) ?? body.whatsappNumber }) // 077… is how people write it here
    if (!r.ok) errors.whatsappNumber = 'Write it like 077 123 4567, or +27 82 123 4567 for another country.'
    else if (!r.value.whatsappNumber) errors.whatsappNumber = 'Enter the WhatsApp number customers should write to.'
    else value.whatsappNumber = r.value.whatsappNumber
  }
  if ('sells' in body) {
    if (body.sells === 'fashion' || body.sells === 'other') value.sells = body.sells
    else errors.sells = 'Choose what this website sells.'
  }
  if ('design' in body) {
    if (DESIGNS.includes(body.design as Design)) value.design = body.design as Design
    else errors.design = 'Choose a design.'
  }
  if ('mainColour' in body) {
    const c = typeof body.mainColour === 'string' ? body.mainColour.toLowerCase() : null
    if (isColour(c)) value.mainColour = c
    else errors.mainColour = 'Choose a colour.'
  }
  if ('background' in body) {
    if (isBackground(body.background)) value.background = body.background
    else errors.background = 'Choose a background.'
  }
  return result(body, ['name', 'tagline', 'logoKey', 'whatsappNumber', 'sells', 'design', 'mainColour', 'background', 'terms'], errors, value)
}

const isPrice = (v: unknown): v is number => typeof v === 'number' && v > 0 && v <= OFFER_PRICE_MAX && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6
const PRICE_ERROR = 'Enter the price in numbers, for example 12.50.'

function photoKeys(keys: unknown): { value: string[] } | { error: string } {
  if (!Array.isArray(keys) || !keys.length || !keys.every(isValidImageKey)) return { error: 'Choose at least one photo.' }
  return keys.length > GALLERY_MAX_IMAGES ? { error: `Choose at most ${GALLERY_MAX_IMAGES} photos.` } : { value: [...new Set(keys as string[])] }
}

/** A whole offer: every field is needed, so half an offer can never be saved. */
export function checkOffer(body: unknown): Checked<Omit<SiteOffer, 'productId'>> {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the product details.' } }
  const errors: FieldErrors = {}
  const title = line(body.title, PUBLIC_NAME_MAX, 'Give the product a name.')
  if ('error' in title) errors.title = title.error
  const price = body.priceUsd
  if (price !== null && !isPrice(price)) errors.priceUsd = PRICE_ERROR
  const photos = photoKeys(body.imageKeys)
  if ('error' in photos) errors.imageKeys = photos.error
  if (typeof body.live !== 'boolean') errors.live = 'Must be on or off.'
  return result(body, ['title', 'priceUsd', 'imageKeys', 'live'], errors, {
    title: 'value' in title ? title.value : '',
    priceUsd: price as number | null,
    imageKeys: 'value' in photos ? photos.value : [],
    live: body.live as boolean,
  })
}

/** What was typed as a price: a number, or null when it is not one. "1,200" is 1200; "12,50" could mean two things and is refused. */
export function priceFromText(text: string): number | null {
  let t = text.trim().replace(/^\$\s*/, '')
  if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) t = t.replaceAll(',', '')
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null
}

/** A product added from a phone, with the websites that show it. */
export interface NewWebsiteProduct {
  name: string
  /** The first is the main photo. */
  imageKeys: string[]
  /** The selling price. Null only when it is hidden. */
  priceUsd: number | null
  /** The websites say "Ask for the price". */
  hidePrice: boolean
  quantity: number
  /** One of the two, or neither when no website shows the product yet. */
  categoryId: number | null
  newCategory: string
  websiteIds: string[]
  description: string
  sizes: string
  /** As the owner writes them, for example "Black, Navy". Absent: not sent, so kept as it is. */
  colours?: string
  /** ZP-981: the sizes and colours that are finished for now. Absent: not sent, so kept as they are. */
  sizesOut?: string
  coloursOut?: string
  /** ZP-981: how many of each size and colour. Absent: not sent, kept. Empty: counted as one number. With rows, `quantity` is their sum. */
  variants?: VariantCount[]
  costUsd: number | null
  /** Absent: not sent, so kept as it is. */
  specs?: ProductSpecs | null
  /** Empty: the app gives the next number. */
  itemNumber: string
}

/** The electronics facts. Errors are keyed `specs.<field>`; empty ones are simply left out. */
function checkSpecs(v: unknown, errors: FieldErrors): ProductSpecs | null {
  if (v === null) return null
  if (!isBody(v)) { errors.specs = 'Expected the product details.'; return null }
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === '' || x === undefined) continue
    if (k === 'brand' || k === 'model' || k === 'warranty' || k === 'inBox') {
      const r = line(x, SPEC_TEXT_MAX[k], null)
      if ('error' in r) errors[`specs.${k}`] = r.error
      else if (r.value) out[k] = r.value.replace(/\s+/g, ' ')
    } else if (k === 'ramGb' ? isRam(x) : k === 'storageGb' ? isStorage(x) : k === 'condition' && isCondition(x)) out[k] = x
    else errors[(SPEC_KEYS as readonly string[]).includes(k) ? `specs.${k}` : 'specs'] = 'Choose one from the list.'
  }
  return Object.keys(out).length ? (out as ProductSpecs) : null
}

/** `partial`: a product that no website shows may be kept without a photo or a price (editing an unfinished one). */
export function checkNewProduct(body: unknown, partial = false): Checked<NewWebsiteProduct> {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the product details.' } }
  const errors: FieldErrors = {}
  const text = (field: 'name' | 'newCategory' | 'description' | 'sizes' | 'colours' | 'itemNumber', max: number, required: string | null = null, multiline = false): string => {
    const r = line(body[field] ?? '', max, required, multiline)
    if ('value' in r) return r.value
    errors[field] = r.error
    return ''
  }
  const value: NewWebsiteProduct = {
    name: text('name', PUBLIC_NAME_MAX, 'Give the product a name.'),
    newCategory: text('newCategory', CATEGORY_NAME_MAX),
    description: text('description', PUBLIC_DESCRIPTION_MAX, null, true),
    sizes: text('sizes', SHORT_TEXT_MAX),
    itemNumber: text('itemNumber', ITEM_NUMBER_MAX),
    imageKeys: [], websiteIds: [], quantity: 0, categoryId: null, hidePrice: body.hidePrice === true, priceUsd: null, costUsd: null,
  }
  if (body.colours !== undefined) value.colours = text('colours', SHORT_TEXT_MAX)
  // ZP-981: sent as a list (as the product is read) or as words with commas.
  for (const field of ['sizesOut', 'coloursOut'] as const) {
    const given = body[field]
    if (given === undefined) continue
    const r = line(Array.isArray(given) && given.every((x) => typeof x === 'string') ? given.join(', ') : given, SHORT_TEXT_MAX, null, false)
    if ('value' in r) value[field] = r.value
    else errors[field] = r.error
  }
  if (body.variants !== undefined) {
    const r = checkCountsShape(body.variants)
    if (r.ok) value.variants = r.value
    else errors.variants = r.error
  }
  if (body.specs !== undefined) value.specs = checkSpecs(body.specs, errors)
  const loose = partial && Array.isArray(body.websiteIds) && !body.websiteIds.length
  const photos = photoKeys(body.imageKeys)
  if (loose && Array.isArray(body.imageKeys) && !body.imageKeys.length) value.imageKeys = []
  else if ('error' in photos) errors.imageKeys = 'Add at least one photo.'
  else value.imageKeys = photos.value
  if (isPrice(body.priceUsd)) value.priceUsd = body.priceUsd
  else if (body.priceUsd != null || !(value.hidePrice || loose)) errors.priceUsd = PRICE_ERROR
  if (body.costUsd != null) {
    if (body.costUsd === 0 || isPrice(body.costUsd)) value.costUsd = body.costUsd
    else errors.costUsd = 'Enter the cost in numbers, for example 8.50, or leave it empty.'
  }
  const n = body.quantity
  if (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= STOCK_MAX) value.quantity = n
  else errors.quantity = 'Enter how many you have, for example 5. Use 0 if there are none yet.'
  const ids = body.websiteIds
  if (Array.isArray(ids) && ids.every((x) => typeof x === 'string')) value.websiteIds = [...new Set(ids as string[])]
  else errors.websiteIds = 'Choose the websites again.'
  if (body.categoryId != null) {
    if (Number.isInteger(body.categoryId) && (body.categoryId as number) > 0) value.categoryId = body.categoryId as number
    else errors.categoryId = 'Choose a category.'
  }
  if (value.categoryId === null && !value.newCategory && !errors.newCategory && value.websiteIds.length) errors.categoryId = 'Choose a category, so customers can find the product.'
  return result(body, ['name', 'imageKeys', 'priceUsd', 'hidePrice', 'quantity', 'categoryId', 'newCategory', 'websiteIds', 'description', 'sizes', 'colours', 'sizesOut', 'coloursOut', 'variants', 'costUsd', 'itemNumber', 'specs'], errors, value)
}

/** What was typed as a count: a whole number, or null when it is not one. */
export function countFromText(text: string): number | null {
  return /^\d{1,7}$/.test(text.trim()) ? Number(text) : null
}

/** The same for a product that is already there. Its item number is fixed. */
export type EditedWebsiteProduct = NewWebsiteProduct & {
  /** The stock the owner saw. Stock changes only when they typed another number. */
  stockWas: number
  /** ZP-981: the counts and prices by size and colour the owner saw. Theirs are written only when they changed them, and only over exactly these. */
  variantsWas?: VariantCount[]
  /** ZP-1331: what each website had for this product when the form was opened (edit-product.ts). The save is refused when it is no longer so. */
  offersWas?: Record<string, string>
}

export function checkEditedProduct(body: unknown): Checked<EditedWebsiteProduct> {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the product details.' } }
  const { stockWas, variantsWas, offersWas, waiting: _waiting, ...rest } = body
  const r = checkNewProduct(rest, true)
  if (!r.ok) return r
  if (!Number.isInteger(stockWas)) return { ok: false, errors: { quantity: 'Open the product again.' } }
  const was = variantsWas === undefined ? undefined : checkCountsShape(variantsWas)
  if (was && !was.ok) return { ok: false, errors: { variants: 'Open the product again.' } }
  const sites = offersWas === undefined ? undefined : isBody(offersWas) && Object.keys(offersWas).length <= 50 && Object.values(offersWas).every((v) => typeof v === 'string' && v.length <= 40) ? (offersWas as Record<string, string>) : null
  if (sites === null) return { ok: false, errors: { websiteIds: 'Open the product again.' } }
  return { ok: true, value: { ...r.value, stockWas: stockWas as number, ...(was ? { variantsWas: was.value } : {}), ...(sites ? { offersWas: sites } : {}) } }
}
