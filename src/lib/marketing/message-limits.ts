// ZP-1128 (MM-12): how often one person may be messaged, and quiet hours. Harare time (UTC+2 all year, no daylight
// saving). Checked at the one place a message is handed to a provider (continueSending in broadcasts.ts), right before
// each person, every time: a message that waited for quiet hours to end is checked again from scratch when it wakes.
import type { Db } from './audit'
import { currentShopKey } from '@/lib/shop-key'

const HARARE_OFFSET_MIN = 120
const DAY_MIN = 24 * 60

/** Minutes after midnight in Harare for this instant (0 to 1439). */
export function harareMinutes(now: Date): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + HARARE_OFFSET_MIN) % DAY_MIN
}

/** "20:00" for 1200. */
export function clock(minutes: number): string {
  const m = ((minutes % DAY_MIN) + DAY_MIN) % DAY_MIN
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

export interface QuietHours { quietHoursEnabled: boolean; quietHoursStart: number; quietHoursEnd: number }

/** True while quiet hours hold. Start is inside, end is outside (20:00 is quiet, 08:00 is not). Equal start and end = none. */
export function inQuietHours(now: Date, q: QuietHours): boolean {
  if (!q.quietHoursEnabled || q.quietHoursStart === q.quietHoursEnd) return false
  const m = harareMinutes(now)
  return q.quietHoursStart < q.quietHoursEnd ? m >= q.quietHoursStart && m < q.quietHoursEnd : m >= q.quietHoursStart || m < q.quietHoursEnd
}

/** The plain reason sending is waiting now, or null outside quiet hours. */
export function quietHoursNow(now: Date, q: QuietHours): string | null {
  if (!inQuietHours(now, q)) return null
  return `Quiet hours: nothing is sent between ${clock(q.quietHoursStart)} and ${clock(q.quietHoursEnd)}, Harare time. The rest go after ${clock(q.quietHoursEnd)}.`
}

export interface PersonLimit { messagePerPersonLimit: number; messagePerPersonDays: number }

const PURPOSE_WORDS: Record<string, [string, string]> = {
  PROMOTION: ['offer or recommendation message', 'offer or recommendation messages'], REVIEW_REQUEST: ['feedback request', 'feedback requests'],
  REFERRAL_REQUEST: ['offer or recommendation message', 'offer or recommendation messages'],
}
/** ZP-1117: which purposes are counted together for the per-person limit. A recommendation request counts with offers. */
export const LIMIT_GROUP: Record<string, string[]> = { PROMOTION: ['PROMOTION', 'REFERRAL_REQUEST'], REFERRAL_REQUEST: ['PROMOTION', 'REFERRAL_REQUEST'], REVIEW_REQUEST: ['REVIEW_REQUEST'] }

/** The skip reason for a person over the limit, in plain words. */
export function overLimitReason(purpose: string, l: PersonLimit): string {
  const [one, many] = PURPOSE_WORDS[purpose] ?? PURPOSE_WORDS.PROMOTION
  return `Already had ${l.messagePerPersonLimit} ${l.messagePerPersonLimit === 1 ? one : many} in the last ${l.messagePerPersonDays} ${l.messagePerPersonDays === 1 ? 'day' : 'days'}.`
}

/**
 * Why this person may not get this message now because of the per-person limit, or null when they may. Counts what
 * already reached them for the same purpose (offers and feedback requests apart): sent, being sent by another run,
 * and "not sure" (it may have arrived), within the window. `exceptRecipientId` is the row being sent now.
 */
export async function personLimitReason(db: Db, a: { contactId: number; purpose: string; now: Date; exceptRecipientId: number; limits: PersonLimit }): Promise<string | null> {
  const since = new Date(a.now.getTime() - a.limits.messagePerPersonDays * DAY_MIN * 60_000)
  const had = await db.marketingBroadcastRecipient.count({
    where: {
      contactId: a.contactId,
      id: { not: a.exceptRecipientId },
      broadcast: { shopKey: currentShopKey(), purpose: { in: LIMIT_GROUP[a.purpose] ?? [a.purpose] } },
      OR: [
        { status: 'SENT', sentAt: { gte: since } },
        { status: 'SENDING', updatedAt: { gte: since } },
        { status: 'FAILED', error: { startsWith: 'Not sure' }, updatedAt: { gte: since } },
      ],
    },
  })
  return had >= a.limits.messagePerPersonLimit ? overLimitReason(a.purpose, a.limits) : null
}
