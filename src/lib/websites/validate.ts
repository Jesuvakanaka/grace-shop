// ZP-975: checks for what an owner types about a website and its products. Pure; used by the screens and the API.
import type { SiteOffer, WebsitePatch } from '@/lib/business-context'
import { checkCharacters, validateSiteSettingsInput, type FieldErrors } from '@/lib/site-settings/validate'
import { isValidImageKey } from '@/lib/storage/keys'
import { GALLERY_MAX_IMAGES, PUBLIC_NAME_MAX } from '@/lib/website/labels'

export const SITE_NAME_MAX = 40
export const SITE_TAGLINE_MAX = 80
export const OFFER_PRICE_MAX = 1_000_000

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors }
type Body = Record<string, unknown>

const isBody = (v: unknown): v is Body => typeof v === 'object' && v !== null && !Array.isArray(v)

function line(v: unknown, max: number, required: string | null): { value: string } | { error: string } {
  if (typeof v !== 'string') return { error: 'Must be text.' }
  const c = checkCharacters(v, false)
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
  if ('logoKey' in body) {
    if (body.logoKey === null || isValidImageKey(body.logoKey)) value.logoKey = body.logoKey
    else errors.logoKey = 'Upload the logo again.'
  }
  if ('whatsappNumber' in body) {
    const r = validateSiteSettingsInput({ whatsappNumber: body.whatsappNumber })
    if (!r.ok) errors.whatsappNumber = r.errors.whatsappNumber
    else if (!r.value.whatsappNumber) errors.whatsappNumber = 'Enter the WhatsApp number customers should write to.'
    else value.whatsappNumber = r.value.whatsappNumber
  }
  return result(body, ['name', 'tagline', 'logoKey', 'whatsappNumber'], errors, value)
}

/** A whole offer: every field is needed, so half an offer can never be saved. */
export function checkOffer(body: unknown): Checked<Omit<SiteOffer, 'productId'>> {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the product details.' } }
  const errors: FieldErrors = {}
  const title = line(body.title, PUBLIC_NAME_MAX, 'Give the product a name.')
  if ('error' in title) errors.title = title.error
  const price = body.priceUsd
  if (price !== null && !(typeof price === 'number' && price > 0 && price <= OFFER_PRICE_MAX && Math.abs(price * 100 - Math.round(price * 100)) < 1e-6)) {
    errors.priceUsd = 'Enter a price above 0, with at most two decimals, e.g. 12.50.'
  }
  const keys = body.imageKeys
  if (!Array.isArray(keys) || !keys.length || !keys.every(isValidImageKey)) errors.imageKeys = 'Choose at least one photo.'
  else if (keys.length > GALLERY_MAX_IMAGES) errors.imageKeys = `Choose at most ${GALLERY_MAX_IMAGES} photos.`
  if (typeof body.live !== 'boolean') errors.live = 'Must be on or off.'
  return result(body, ['title', 'priceUsd', 'imageKeys', 'live'], errors, {
    title: 'value' in title ? title.value : '',
    priceUsd: price as number | null,
    imageKeys: [...new Set(Array.isArray(keys) ? (keys as string[]) : [])],
    live: body.live as boolean,
  })
}

/** What was typed as a price: a number, or null when it is not one. "1,200" is refused rather than read as 1.2. */
export function priceFromText(text: string): number | null {
  const t = text.trim().replace(/^\$\s*/, '')
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null
}
