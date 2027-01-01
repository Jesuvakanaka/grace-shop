// ZP-1558, ZP-992: what happens to a website when it is not paid for, or its owner stops it. Pure; safe on the client.
// The days are agreed in the VS11 offer: overdue 1-7 it stays online, 8-30 it is offline, 31-90 it is stored. From day 91 Vyra
// may write to the owner and look at whether it can go. Nothing here, or anywhere else, removes anything.
import { addShopDays, shopDayDate } from '@/lib/shop-day'
import type { PlanUse } from './usage'

export const GRACE_DAYS = 7
export const PAUSED_DAYS = 30
export const KEPT_DAYS = 90
export const TRIAL_DAYS = 14
export const TRIAL_KEPT_DAYS = 60
/** Days before the end when the owner's screens begin to say so. */
export const REMIND_DAYS = 7

export const STUDIO = 'studio'
export const websiteService = (id: string): string => `website:${id}`

/** Days are "YYYY-MM-DD" in Zimbabwe. */
import type { Billing } from './bill'
export interface Plan { paidUntil: string | null; trial: boolean; stoppedOn: string | null }
export const NO_PLAN: Plan = { paidUntil: null, trial: false, stoppedOn: null }

export type Stage = 'on' | 'ending' | 'grace' | 'paused' | 'stored' | 'review'
export interface PlanState {
  stage: Stage
  online: boolean
  /** The last day paid for or agreed; null when there is no end. */
  last: string | null
  /** Days after `last`; 0 or less while it has not passed. */
  day: number
  /** The first day offline. */
  offlineFrom: string | null
  /** Everything is kept at least up to this day. */
  keptUntil: string | null
}

const between = (from: string, to: string): number => Math.round((shopDayDate(to).getTime() - shopDayDate(from).getTime()) / 86_400_000)

export function planState(p: Plan, today: string): PlanState {
  const last = p.paidUntil ?? p.stoppedOn
  if (last === null) return { stage: 'on', online: true, last, day: 0, offlineFrom: null, keptUntil: null }
  const day = between(last, today)
  const grace = p.trial || p.stoppedOn ? 0 : GRACE_DAYS
  const kept = p.trial ? TRIAL_KEPT_DAYS : KEPT_DAYS
  const stage: Stage = day <= 0 ? (p.stoppedOn ? 'ending' : 'on') : day <= grace ? 'grace' : day <= PAUSED_DAYS ? 'paused' : day <= kept ? 'stored' : 'review'
  return { stage, online: stage === 'on' || stage === 'ending' || stage === 'grace', last, day, offlineFrom: addShopDays(last, grace + 1), keptUntil: addShopDays(last, kept) }
}

/** The owner may take a stop back alone, unless the website would still be offline for want of a payment. */
export const canKeep = (p: Plan, today: string): boolean => p.stoppedOn !== null && planState({ ...p, stoppedOn: null }, today).online

/** What the owner's screens get. */
export interface OwnerPlans {
  today: string
  /** Vyra's WhatsApp number, digits only; null when none is set. */
  contact: string | null
  /** toApprove (ZP-1331): products taken off this website until the owner looks. */
  websites: { service: string; name: string; host: string; open: boolean; waiting: boolean; plan: Plan; toApprove?: number }[]
  studioOff: boolean
  /** Null when Vyra makes no bills on this server. */
  billing: Billing | null
  use: PlanUse
  /** Newest first. */
  messages: OwnerMessageRow[]
  /** Where Vyra may write to this owner. */
  phone: string | null
  /** ZP-1668: where notices go by themselves, and whether the only-helpful ones are not wanted outside the app. */
  email?: string | null
  optionalOff?: boolean
}

export interface OwnerMessageRow { id: number; kind: string; title: string; text: string; day: string; seen: boolean }
