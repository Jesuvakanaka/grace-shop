// VYRA Quick post (ZP-1131): the simple Advert choices. Pure and client safe.
// The Advert view is a thin layer on the hub's ads (ads.ts): it makes an ordinary Meta ad draft from a plain goal,
// one of three audience presets and a daily amount for a few days, then sends it for approval. The ad is created
// PAUSED on Meta only after approval, and nothing is spent until the owner presses Start (all in ads.ts).
import type { AdObjective } from './ad-state'
import type { TargetingSpec } from './audiences'

export const ADVERT_GOALS = ['SEEN', 'WEBSITE', 'WHATSAPP'] as const
export type AdvertGoal = (typeof ADVERT_GOALS)[number]

export const GOAL_DEFS: Record<AdvertGoal, { label: string; explain: string; objective: AdObjective }> = {
  SEEN: { label: 'Get seen', explain: 'Shown to as many people as the money allows, who can like, comment and share.', objective: 'ENGAGEMENT' },
  WEBSITE: { label: 'Visits to the website', explain: 'A "Shop now" button that opens the piece on your website.', objective: 'TRAFFIC' },
  WHATSAPP: { label: 'WhatsApp chats', explain: 'A "Send message" button that opens a WhatsApp chat with the shop.', objective: 'CLICK_TO_WHATSAPP' },
}

export const ADVERT_PLACES = ['BOTH', 'FACEBOOK', 'INSTAGRAM'] as const
export type AdvertPlace = (typeof ADVERT_PLACES)[number]
export const PLACE_DEFS: Record<AdvertPlace, { label: string; available: boolean; reason?: string; platforms: ('FACEBOOK' | 'INSTAGRAM')[] | null; suffix: string }> = {
  BOTH: { label: 'Facebook and Instagram', available: true, platforms: null, suffix: '' },
  FACEBOOK: { label: 'Facebook only', available: true, platforms: ['FACEBOOK'], suffix: ' (Facebook only)' },
  INSTAGRAM: { label: 'Instagram only', available: true, platforms: ['INSTAGRAM'], suffix: ' (Instagram only)' },
}

export const AUDIENCE_PRESETS = ['WOMEN_HARARE', 'EVERYONE_HARARE', 'HARARE_WIDE'] as const
export type AudiencePreset = (typeof AUDIENCE_PRESETS)[number]
const HARARE = { lat: -17.8292, lng: 31.0522 }
export const PRESET_DEFS: Record<AudiencePreset, { label: string; explain: string; targeting: TargetingSpec }> = {
  WOMEN_HARARE: {
    label: 'Women in Harare, 18 to 45',
    explain: 'Within 25 km of the city centre.',
    targeting: { geo: { ...HARARE, radiusKm: 25 }, ageMin: 18, ageMax: 45, genders: ['FEMALE'], interests: [] },
  },
  EVERYONE_HARARE: {
    label: 'Everyone in Harare, 18 to 55',
    explain: 'Women and men within 25 km of the city centre.',
    targeting: { geo: { ...HARARE, radiusKm: 25 }, ageMin: 18, ageMax: 55, genders: [], interests: [] },
  },
  HARARE_WIDE: {
    label: 'Harare and around, 18 to 65',
    explain: 'Everyone within 80 km, including Chitungwiza, Norton and Ruwa.',
    targeting: { geo: { ...HARARE, radiusKm: 80 }, ageMin: 18, ageMax: 65, genders: [], interests: [] },
  },
}
/** The saved audience a preset uses for a placement (found by this name, made the first time). */
export const presetAudienceName = (p: AudiencePreset, where: AdvertPlace = 'BOTH') => `Quick post: ${PRESET_DEFS[p].label}${PLACE_DEFS[where].suffix}`
/** The preset's targeting with the placement added (left out for both = Meta's automatic placement). */
export function presetTargeting(p: AudiencePreset, where: AdvertPlace = 'BOTH'): TargetingSpec {
  const platforms = PLACE_DEFS[where].platforms
  return platforms ? { ...PRESET_DEFS[p].targeting, platforms } : { ...PRESET_DEFS[p].targeting }
}

export const DAILY_USD = [1, 3, 5, 10] as const
export const ADVERT_DAYS = [3, 7, 14] as const
/** Photos per advert: one is a single photo advert, 2 to 5 a swipe-through (carousel) advert. */
export const MAX_ADVERT_PHOTOS = 5

export const isAdvertGoal = (v: unknown): v is AdvertGoal => typeof v === 'string' && (ADVERT_GOALS as readonly string[]).includes(v)
export const isAdvertPlace = (v: unknown): v is AdvertPlace => typeof v === 'string' && (ADVERT_PLACES as readonly string[]).includes(v)
export const isAudiencePreset = (v: unknown): v is AudiencePreset => typeof v === 'string' && (AUDIENCE_PRESETS as readonly string[]).includes(v)

/** The most the advert can spend: the daily amount times the days. Pure. */
export const advertTotalUsd = (dailyUsd: number, days: number) => dailyUsd * days

/** When the advert runs: from now for `days` whole days. It is created paused, so it spends only after Start. */
export function advertSchedule(now: Date, days: number): { startsAt: Date; endsAt: Date } {
  return { startsAt: new Date(now.getTime()), endsAt: new Date(now.getTime() + days * 86_400_000) }
}
