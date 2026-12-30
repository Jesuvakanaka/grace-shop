// ZP-1125: the shop's day. The one function every money path uses to say which day an instant belongs to, and which
// instants make up a day. Pure (no database, no server time zone): safe on the server and in the browser.
//
// The shop moves from UTC days to Harare days (UTC+2, no daylight saving) once, on a switch day S stored in the
// BusinessCalendar table when the migration ran (S is never changed). The rule:
//   - before S: the UTC date (the old rule, so every closed day keeps its own window and totals);
//   - from S 00:00 UTC on: the Harare date.
// So the windows are:   a day D before S   [D 00:00 UTC, D+1 00:00 UTC)   24 hours
//                       the switch day S   [S 00:00 UTC, S 22:00 UTC)     22 hours (it ends at midnight in Harare)
//                       a day D after S    [D-1 22:00 UTC, D 22:00 UTC)   24 hours (midnight to midnight in Harare)
// Every instant belongs to exactly one day, and a day is stored (cashDate, closingDate) as its date at 00:00 UTC,
// which always falls inside that same day's window.

/** Where the shop's days stand. harareFrom null: the switch was not made (the shop stays on UTC days). */
export interface ShopCalendar {
  /** The switch day S as YYYY-MM-DD, or null. */
  harareFrom: string | null
}

/** UTC days everywhere: what the shop used before the switch, and what it keeps when no switch day was stored. */
export const UTC_DAYS: ShopCalendar = Object.freeze({ harareFrom: null })

const HOUR = 3_600_000
const DAY_MS = 24 * HOUR
/** Harare is UTC+2 all year. */
export const HARARE_OFFSET_MS = 2 * HOUR
export const SHOP_TIME_ZONE = 'Africa/Harare'

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/

/** True for a real calendar date written YYYY-MM-DD. */
export function isShopDay(key: unknown): boolean {
  if (typeof key !== 'string' || !KEY.test(key)) return false
  const d = new Date(`${key}T00:00:00.000Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === key
}

const utcKey = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const keyMs = (key: string) => {
  if (!isShopDay(key)) throw new Error(`Not a day: ${String(key)}. Write it as YYYY-MM-DD.`)
  return Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)))
}

/** The day `key` + n days. */
export function addShopDays(key: string, n: number): string {
  return utcKey(keyMs(key) + n * DAY_MS)
}

/** An instant on the shop's clock, e.g. "2026-12-29 14:05". A time to read, not the day it counts for: that is shopDayOf. */
export function shopClock(t: Date): string {
  return new Date(t.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}

/** The shop day of an instant, as YYYY-MM-DD. */
export function shopDayOf(t: Date, cal: ShopCalendar): string {
  const ms = t.getTime()
  if (Number.isNaN(ms)) throw new Error('Not a time.')
  if (!cal.harareFrom || ms < keyMs(cal.harareFrom)) return utcKey(ms)
  return utcKey(ms + HARARE_OFFSET_MS)
}

/** The instants of a shop day: gte (inclusive) to lt (exclusive). */
export function shopDayWindow(key: string, cal: ShopCalendar): { gte: Date; lt: Date } {
  const start = keyMs(key)
  if (!cal.harareFrom || key < cal.harareFrom) return { gte: new Date(start), lt: new Date(start + DAY_MS) }
  if (key === cal.harareFrom) return { gte: new Date(start), lt: new Date(start + DAY_MS - HARARE_OFFSET_MS) }
  return { gte: new Date(start - HARARE_OFFSET_MS), lt: new Date(start + DAY_MS - HARARE_OFFSET_MS) }
}

/** The instants from the start of day `from` to the end of day `to` (both inclusive). */
export function shopDaysWindow(from: string, to: string, cal: ShopCalendar): { gte: Date; lt: Date } {
  return { gte: shopDayWindow(from, cal).gte, lt: shopDayWindow(to, cal).lt }
}

/** How a day is stored in cashDate and closingDate: its date at 00:00 UTC (inside its own window). */
export function shopDayDate(key: string): Date {
  return new Date(keyMs(key))
}

/** The day a stored cashDate or closingDate stands for. */
export function storedShopDay(d: Date): string {
  return utcKey(d.getTime())
}

/** Hours in a shop day: 24, or 22 for the switch day. */
export function shopDayHours(key: string, cal: ShopCalendar): number {
  const w = shopDayWindow(key, cal)
  return (w.lt.getTime() - w.gte.getTime()) / HOUR
}

/** One plain line for the owner about a day that is not 24 hours, or null. */
export function shopDayNote(key: string, cal: ShopCalendar): string | null {
  if (cal.harareFrom && key === cal.harareFrom) {
    return `${formatShopDay(key)} is 22 hours long. It is the day the shop moved to Harare days: it ends at midnight in Harare instead of 2 am, and every day after it runs midnight to midnight Harare time.`
  }
  return null
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** The day written for the owner, for example "Sunday 29 November 2026". */
export function formatShopDay(key: string): string {
  const d = new Date(keyMs(key))
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** ZP-1690: the one line every record refused by a closed day gives: a sale, an expense, a payment or a refund. */
export function closedDayMessage(day: string, isToday: boolean): string {
  return isToday
    ? `Today (${formatShopDay(day)}) is already closed, so nothing more can be added to it. Record it tomorrow and note the real date.`
    : `${formatShopDay(day)} is already closed, so its records cannot change.`
}

/**
 * An imported date or date and time, as an instant. A date alone stays at 00:00 UTC (the same day under both rules).
 * A date with a time and no zone is a time on the shop's clock in Harare. A spreadsheet serial number is read the
 * same way (whole days, then the time of day in Harare). Anything else is parsed as before. Null when it is no date.
 */
export function importedInstant(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 1 || raw > 2_958_465) return null
    const days = Math.floor(raw)
    const timeMs = Math.round((raw - days) * DAY_MS)
    const dayMs = Date.UTC(1899, 11, 30) + days * DAY_MS
    return new Date(timeMs === 0 ? dayMs : dayMs + timeMs - HARARE_OFFSET_MS)
  }
  const s = String(raw).trim()
  if (isShopDay(s)) return shopDayDate(s)
  const local = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (local && isShopDay(local[1])) {
    const [h, m, sec] = [Number(local[2]), Number(local[3]), Number(local[4] ?? 0)]
    if (h > 23 || m > 59 || sec > 59) return null
    return new Date(keyMs(local[1]) + ((h * 60 + m) * 60 + sec) * 1000 - HARARE_OFFSET_MS)
  }
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}
