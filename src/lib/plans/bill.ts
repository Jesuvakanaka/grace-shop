// ZP-1676, ZP-992: what a bill from Vyra says and how its prices are worked out. Pure; safe on the client. A bill is for what
// Vyra sells to the business. It has nothing to do with what the shop sells to its own customers.
import { shopDayDate } from '@/lib/shop-day'
import { dayText } from './day-text'
import { priceUsd, tierOf, tierOn, type Chosen, type Months, type Tier } from './tiers'

export type BillLine =
  | { kind: 'period'; service: string; name: string; tier: Tier; months: Months; second: boolean; from: string; to: string; onOpening: boolean; cents: number }
  | { kind: 'bigger'; service: string; name: string; tier: Tier; was: Tier; from: string; to: string; cents: number }
  | { kind: 'setup'; service: string; name: string; level: SetupLevel; cents: number }
  | { kind: 'credits'; credits: number; cents: number }
/** What a payment switched on, with the days as they really became. `owes`: credits already used when the money went back. */
export type Granted = { service: string; tier: Tier; from: string; to: string; onOpening?: boolean } | { credits: number; owes?: number }

/** Once-off fees of the VS11 offer. Doing it yourself is free, so it has no bill. */
export const SETUP = { assisted: { cents: 50_00, name: 'Set-up of 10 products and 30 minutes of training' }, managed: { cents: 150_00, name: 'Set-up of 50 products and one hour of training' } } as const
export type SetupLevel = keyof typeof SETUP
/** A bill that counts days can be paid on the day it is made and the two after. */
export const BIGGER_DAYS = 3
export const CURRENCY = 'USD'

export const money = (cents: number): string => `$${(cents / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const daysFrom = (from: string, to: string): number => Math.round((shopDayDate(to).getTime() - shopDayDate(from).getTime()) / 86_400_000)

/** The last day of a period: 15 January and 1 month is 14 February; 31 January is the last day of February. */
export function periodEnd(from: string, months: number): string {
  const [y, m, d] = from.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d - 1, last))).toISOString().slice(0, 10)
}
export const periodCents = (tier: Tier, months: Months, second: boolean): number => Math.round(priceUsd(tier, months, second) * 100)

export interface PaidPeriod { from: string; to: string; months: Months; second: boolean; onOpening: boolean }
/**
 * A bigger plan for the days that are paid already: the difference between the two prices, for the days from `start` to the
 * end, in each paid period with its own length and discount. Rounded down to a whole cent.
 */
export function biggerCents(plan: Chosen, to: Tier, start: string, periods: readonly PaidPeriod[]): number {
  let sum = 0
  for (const p of periods) {
    const from = p.from > start ? p.from : start
    if (from > p.to) continue
    const has = tierOn(plan, from)
    if (!has) continue
    sum += Math.max(0, periodCents(to, p.months, p.second) - periodCents(has, p.months, p.second)) * (daysFrom(from, p.to) + 1) / (daysFrom(p.from, p.to) + 1)
  }
  return Math.floor(sum + 1e-6)
}

const long = (months: number) => (months === 1 ? '1 month' : `${months} months`)
/** One line of a bill in plain words. `got`: the days that the payment really gave, once it is paid. */
export function lineText(l: BillLine, got?: Granted): string {
  if (l.kind === 'credits') return `${l.credits.toLocaleString('en')} AI credits`
  if (l.kind === 'setup') return `${l.name}: ${SETUP[l.level].name}`
  const g = got && 'service' in got ? got : l
  if (l.kind === 'bigger') return `${l.name}: ${tierOf(l.tier).name} plan instead of ${tierOf(l.was).name}, up to ${dayText(g.to)}`
  return `${l.name}: ${tierOf(l.tier).name} plan, ${long(l.months)}, ${'onOpening' in g && g.onOpening ? 'from the day you open it' : `${dayText(g.from)} to ${dayText(g.to)}`}${l.second ? '. Second website, 20% less' : ''}`
}

export interface Account { id: string; name: string; to: string; holder: string }
export interface Seller { name: string; address: string }
/**
 * ZP-1556: the words a bill is made under, written on the bill itself. `version`: the words in force that day. `agreed`: the
 * owner's own yes to exactly those words for that website or for AI photos, when there is one already; a website that is
 * not open yet is agreed to when it opens.
 */
export interface BillTerms { about: string; version: string; agreed: { by: string; on: string } | null }
export type BillState = 'open' | 'said' | 'late' | 'paid' | 'returned' | 'cancelled'
/** What the owner's screens get. */
export interface BillView {
  number: string
  state: BillState
  day: string
  buyer: string
  seller: Seller
  /** Empty for a bill made before 1 Jan 2027. */
  terms: BillTerms[]
  payTo: Account[]
  lines: { text: string; cents: number }[]
  cents: number
  payBy: string | null
  paid: { day: string; reference: string; to: string } | null
  returnedOn: string | null
  test: boolean
}
export interface Billing { test: boolean; bills: BillView[] }
