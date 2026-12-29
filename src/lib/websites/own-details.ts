// ZP-1672: what one website says about itself when that differs from the business's Site settings. It goes by group, all
// or nothing, so an own address never appears with the other shop's opening hours. Pure; used by the screens and the server.
import type { Website } from '@/lib/business-context'
import type { SiteSettingsData } from '@/lib/site-settings/schema'
import { validateSiteSettingsInput, type FieldErrors } from '@/lib/site-settings/validate'

export const OWN_GROUPS = {
  contact: ['phone', 'email'],
  visit: ['address', 'openingHours', 'holidayNote', 'mapUrl', 'latitude', 'longitude', 'paymentMethods'],
  story: ['aboutHeadline', 'aboutStory', 'aboutImageKey'],
  social: ['instagramUrl', 'facebookUrl', 'tiktokUrl', 'googleReviewUrl'],
  words: ['enquiryTemplate', 'generalEnquiryMessage', 'seoTitle', 'seoDescription'],
} as const satisfies Record<string, readonly (keyof SiteSettingsData)[]>

export type OwnGroup = keyof typeof OWN_GROUPS
export const OWN_GROUP_IDS = Object.keys(OWN_GROUPS) as OwnGroup[]
/** A group that is absent is the business's own. */
export type OwnDetails = { [G in OwnGroup]?: Pick<SiteSettingsData, (typeof OWN_GROUPS)[G][number]> }
/** Null gives a group back to the business's details. */
export type OwnDetailsPatch = { [G in OwnGroup]?: OwnDetails[G] | null }

const isBody = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Every field of a group must be sent, so half a group can never be saved. No field is in two groups: errors go by field. */
export function checkOwnDetails(body: unknown): { ok: true; value: OwnDetailsPatch } | { ok: false; errors: FieldErrors } {
  if (!isBody(body)) return { ok: false, errors: { _form: 'Expected the website details.' } }
  const errors: FieldErrors = {}, value: Record<string, unknown> = {}
  for (const [group, given] of Object.entries(body)) {
    if (!Object.hasOwn(OWN_GROUPS, group)) { errors[group] = 'Unknown field.'; continue }
    if (given === null) { value[group] = null; continue }
    if (!isBody(given)) { errors[group] = 'Expected the website details.'; continue }
    const fields: readonly string[] = OWN_GROUPS[group as OwnGroup]
    for (const f of fields) if (!Object.hasOwn(given, f)) errors[f] = 'Fill in this field, or leave it empty.'
    for (const f of Object.keys(given)) if (!fields.includes(f)) errors[f] = 'Unknown field.'
    const r = validateSiteSettingsInput(given)
    if (!r.ok) Object.assign(errors, r.errors)
    else value[group] = r.value
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: value as OwnDetailsPatch }
}

/** As kept in the database. A group that no longer passes the checks reads as the business's own. */
export function readOwnDetails(stored: unknown): OwnDetails {
  if (!isBody(stored)) return {}
  const out: OwnDetails = {}
  for (const g of OWN_GROUP_IDS) {
    if (!stored[g]) continue
    const r = checkOwnDetails({ [g]: stored[g] })
    if (r.ok) Object.assign(out, r.value)
  }
  return out
}

/** What goes on top of the business's Site settings for this website. Calls go to its WhatsApp number unless it has its own phone. */
export function settingsOf(w: Pick<Website, 'whatsappNumber' | 'own'>): Partial<SiteSettingsData> {
  return Object.assign({}, w.whatsappNumber ? { whatsappNumber: w.whatsappNumber, phone: w.whatsappNumber } : {}, ...Object.values(w.own))
}
