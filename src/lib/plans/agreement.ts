// ZP-1667: what an owner agrees to before a website opens or AI photos start, in plain words, with its price. Pure; safe on
// the client. Every point is from the VS11 offer (22 December 2026) or says what the program does. Raise the version when a
// point changes: owners are then asked again at their next opening or first use, and what they agreed to before stays written down.
import { KEPT_DAYS, GRACE_DAYS, TRIAL_DAYS, TRIAL_KEPT_DAYS } from './stages'
import { TIERS, tierOf, TRIAL_PRODUCTS, type Tier } from './tiers'
import { CREDITS_PER_USD, LISTING_CREDITS, PHOTO_CREDITS } from '@/lib/studio/prices'

export interface Agreement { version: string; price: string; points: readonly string[] }

export const WEBSITE_TERMS = {
  version: 'website-1',
  points: [
    'Vyra runs the website: its place on the internet, its upkeep and its safe connection.',
    'You look after what is on it: products, stock, prices, your rules for paying and exchanges, and your answers to customers. Use only photos and words you are allowed to use.',
    'A WhatsApp message from a customer is a question, not a paid sale. Vyra takes no money from your customers.',
    'Nothing renews or is charged by itself. You decide and pay for each period.',
    `If a payment is late, the website stays online for ${GRACE_DAYS} more days. After that it goes offline. Everything is kept for at least ${KEPT_DAYS} days, and Vyra writes to you before anything is removed.`,
    'You may stop at any time, without a penalty, and download your data free.',
  ],
} as const
export const STUDIO_TERMS = {
  version: 'studio-1',
  points: [
    'You pay for credits before you use them. Nothing is added or charged without your yes.',
    'The credits for one product are set aside first. You pay only for what is made; the rest comes back.',
    'If the AI gets your product wrong, we correct it free. Another look, because you want one, uses new credits.',
    'Your photos and your note are sent to the AI companies Vyra uses, only to make your photos and words.',
    'Use only photos you took yourself or are allowed to use.',
    'AI can make mistakes. Compare each photo and each word with your product before customers see it.',
  ],
} as const

export const STUDIO_PRICE = `${CREDITS_PER_USD} credits cost $1. A description uses ${LISTING_CREDITS} credits and a photo ${PHOTO_CREDITS}.`
/** What a website costs from the day it opens; null when nothing is decided yet. */
export function websitePrice(plan: 'paid' | 'trial' | 'none', tier: Tier | null): string | null {
  if (plan === 'none') return null
  if (plan === 'trial') return `Free for ${TRIAL_DAYS} days from the day you open it, with up to ${TRIAL_PRODUCTS} products. If you want to go on after that, plans start at $${TIERS[0].monthlyUsd} a month. If not, it goes offline and is kept for ${TRIAL_KEPT_DAYS} days.`
  return tier ? `The ${tierOf(tier).name} plan: $${tierOf(tier).monthlyUsd} a month, less any discount you agreed with Vyra.` : 'The price you agreed with Vyra.'
}
