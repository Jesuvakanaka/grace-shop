// ZP-1666: what Studio work costs, in credits (VS11 offer, 22 December 2026: 100 credits per $1). Pure; safe on the client.
export const CREDITS_PER_USD = 100
export const LISTING_CREDITS = 5
export const PHOTO_CREDITS = 25
export type Unit = 'listing' | 'photo-0' | 'photo-1' | 'photo-2'
/** The second look at a part (ZP-1623): Vyra pays for it, the shop never does. */
export type CheckUnit = `check-${Unit}`
export const checkOf = (unit: Unit): CheckUnit => `check-${unit}`
export const unitPrice = (unit: Unit): number => (unit === 'listing' ? LISTING_CREDITS : PHOTO_CREDITS)
/** The whole quote for one piece. */
export const quote = (imageMode: 'AI' | 'OWN'): number => LISTING_CREDITS + (imageMode === 'AI' ? 3 * PHOTO_CREDITS : 0)
export const MONTHLY_LIMIT_MAX = 1_000_000

/** What the owner's screen shows. `sample`: made-up pictures on a test copy, no AI and no cost. */
export interface StudioBalance {
  available: number
  held: number
  usedThisMonth: number
  monthlyLimit: number | null
  sample: boolean
  /** The owner turned AI photos off (Your plan). */
  off: boolean
  recent: { id: number; kind: 'FUND' | 'HOLD' | 'CHARGE' | 'RELEASE' | 'FREE_REDO' | 'REVERSAL' | 'REFUND'; credits: number; unit: string | null; draftId: number | null; at: string }[]
}
