// ZP-991: the three plans, what each holds and what it costs. Pure; safe on the client. The numbers are the VS11 offer's and
// the VS10 criteria's; nothing else in the app writes a price or a limit of a plan.
import type { Design } from '@/lib/brand'

export type Tier = 'essential' | 'plus' | 'premium'
export interface Limits { products: number | null; storageGb: number | null; visits: number | null; people: number | null; designs: readonly Design[] }
const ALL: readonly Design[] = ['immersive', 'technology', 'classic']

export const TIERS: { tier: Tier; name: string; monthlyUsd: number; limits: Limits & { products: number; storageGb: number; visits: number; people: number } }[] = [
  { tier: 'essential', name: 'Essential', monthlyUsd: 15, limits: { products: 150, storageGb: 5, visits: 5_000, people: 1, designs: ['technology', 'classic'] } },
  { tier: 'plus', name: 'Plus', monthlyUsd: 30, limits: { products: 500, storageGb: 15, visits: 15_000, people: 3, designs: ALL } },
  { tier: 'premium', name: 'Premium', monthlyUsd: 50, limits: { products: 1_500, storageGb: 30, visits: 30_000, people: 5, designs: ALL } },
]
export const isTier = (t: unknown): t is Tier => TIERS.some((x) => x.tier === t)
export const tierOf = (t: Tier) => TIERS.find((x) => x.tier === t)!
export const rank = (t: Tier): number => TIERS.findIndex((x) => x.tier === t)

const NONE: Limits = { products: null, storageGb: null, visits: null, people: null, designs: ALL }
/** The offer gives a trial 20 products and every design, and says nothing about the rest. */
export const TRIAL_PRODUCTS = 20
const TRIAL: Limits = { ...NONE, products: TRIAL_PRODUCTS }

export interface Chosen { tier: Tier | null; nextTier: Tier | null; nextFrom: string | null }
/** A smaller plan begins by itself on its day. */
export const tierOn = (c: Chosen, today: string): Tier | null => (c.nextTier && c.nextFrom && today >= c.nextFrom ? c.nextTier : c.tier)
export const limitsOf = (p: Chosen & { trial: boolean }, today: string): Limits => { const t = tierOn(p, today); return p.trial ? TRIAL : t ? tierOf(t).limits : NONE }

// ─── Prices ───────────────────────────────────────────────────────────────────

export const MONTHS = [1, 3, 6, 12] as const
export type Months = (typeof MONTHS)[number]
const FOR_LONGER: Record<Months, number> = { 1: 0, 3: 5, 6: 10, 12: 15 }
export const SECOND_SITE = 20
export const MOST_OFF = 30
/** US dollars for the whole period. `second`: one more website of the same business. Set-up, addresses and AI are apart. */
export function priceUsd(tier: Tier, months: Months, second: boolean): number {
  const off = Math.min(MOST_OFF, FOR_LONGER[months] + (second ? SECOND_SITE : 0))
  return Math.round(tierOf(tier).monthlyUsd * months * (100 - off)) / 100
}

// ─── How full ─────────────────────────────────────────────────────────────────

export interface Use { used: number; limit: number }
export type Fullness = 'fine' | 'filling' | 'almost' | 'full'
/** The offer promises a warning at 70% and at 90%. */
export const fullness = ({ used, limit }: Use): Fullness => (used >= limit ? 'full' : used * 10 >= limit * 9 ? 'almost' : used * 10 >= limit * 7 ? 'filling' : 'fine')
