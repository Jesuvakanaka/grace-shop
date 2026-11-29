// ZP-1125: the shop's day (src/lib/shop-day.ts). Pure: no database. Run in a far-away time zone on purpose, so nothing
// here can lean on the server's own clock zone.
process.env.TZ = 'America/Los_Angeles'
import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  addShopDays, formatShopDay, importedInstant, isShopDay, shopDayDate, shopDayHours, shopDayNote, shopDayOf,
  shopDayWindow, shopDaysWindow, storedShopDay, UTC_DAYS, type ShopCalendar,
} from '../src/lib/shop-day'

const S = '2033-06-15'
const CAL: ShopCalendar = { harareFrom: S }
const utc = (iso: string) => new Date(`${iso}Z`)
const MIN = 60_000

describe('the three kinds of day', () => {
  test('before S a day is the UTC date, 24 hours', () => {
    assert.deepStrictEqual(shopDayWindow('2033-06-14', CAL), { gte: utc('2033-06-14T00:00:00'), lt: utc('2033-06-15T00:00:00') })
    assert.strictEqual(shopDayHours('2033-06-14', CAL), 24)
    assert.strictEqual(shopDayOf(utc('2033-06-14T23:59:59.999'), CAL), '2033-06-14')
  })
  test('day S runs from 00:00 to 22:00 UTC: 22 hours, ending at midnight in Harare', () => {
    assert.deepStrictEqual(shopDayWindow(S, CAL), { gte: utc('2033-06-15T00:00:00'), lt: utc('2033-06-15T22:00:00') })
    assert.strictEqual(shopDayHours(S, CAL), 22)
    assert.strictEqual(shopDayOf(utc('2033-06-15T00:00:00'), CAL), S)
    assert.strictEqual(shopDayOf(utc('2033-06-15T21:59:59.999'), CAL), S)
    assert.strictEqual(shopDayOf(utc('2033-06-15T22:00:00'), CAL), '2033-06-16')
  })
  test('after S a day is midnight to midnight in Harare: 22:00 UTC the day before to 22:00 UTC', () => {
    assert.deepStrictEqual(shopDayWindow('2033-06-16', CAL), { gte: utc('2033-06-15T22:00:00'), lt: utc('2033-06-16T22:00:00') })
    assert.strictEqual(shopDayHours('2033-06-16', CAL), 24)
    // 00:30 in Harare is 22:30 UTC the day before, and belongs to the Harare date.
    assert.strictEqual(shopDayOf(utc('2033-06-16T22:30:00'), CAL), '2033-06-17')
    assert.strictEqual(shopDayOf(utc('2033-06-16T23:59:00'), CAL), '2033-06-17')
    assert.strictEqual(shopDayOf(utc('2033-06-17T00:00:00'), CAL), '2033-06-17')
  })
  test('with no switch day every day stays the UTC date', () => {
    assert.strictEqual(shopDayOf(utc('2033-06-16T22:30:00'), UTC_DAYS), '2033-06-16')
    assert.strictEqual(shopDayHours(S, UTC_DAYS), 24)
    assert.strictEqual(shopDayNote(S, UTC_DAYS), null)
  })
  test('only day S carries a note, in plain words', () => {
    assert.match(shopDayNote(S, CAL)!, /^Wednesday 15 June 2033 is 22 hours long\./)
    assert.doesNotMatch(shopDayNote(S, CAL)!, /\btoday\b/i, 'named by its date, so it reads right on any later day')
    assert.doesNotMatch(shopDayNote(S, CAL)!, /UTC|GMT|\+02/)
    for (const d of ['2033-06-14', '2033-06-16', '2026-01-01']) assert.strictEqual(shopDayNote(d, CAL), null)
  })
})

describe('the every-minute walk (pure): S-2 to S+2', () => {
  test('every minute belongs to exactly one day, the one whose window holds it, and days follow each other with no gap', () => {
    const days = [-3, -2, -1, 0, 1, 2, 3].map((n) => addShopDays(S, n))
    const windows = days.map((d) => [d, shopDayWindow(d, CAL)] as const)
    for (let i = 1; i < windows.length; i++) assert.strictEqual(windows[i][1].gte.getTime(), windows[i - 1][1].lt.getTime(), `no gap or overlap before ${windows[i][0]}`)
    const from = shopDayWindow(addShopDays(S, -2), CAL).gte.getTime()
    const to = shopDayWindow(addShopDays(S, 2), CAL).lt.getTime()
    const count = new Map<string, number>()
    for (let t = from; t < to; t += MIN) {
      const at = new Date(t)
      const day = shopDayOf(at, CAL)
      const holding = windows.filter(([, w]) => w.gte.getTime() <= t && t < w.lt.getTime()).map(([d]) => d)
      assert.deepStrictEqual(holding, [day], at.toISOString())
      count.set(day, (count.get(day) ?? 0) + 1)
    }
    assert.deepStrictEqual([...count.entries()], [
      ['2033-06-13', 1440], ['2033-06-14', 1440], [S, 1320], ['2033-06-16', 1440], ['2033-06-17', 1440],
    ])
  })
  test('a day is stored at its date 00:00 UTC, which is inside its own window, and reads back as the same day', () => {
    for (let n = -5; n <= 5; n++) {
      const d = addShopDays(S, n)
      const stored = shopDayDate(d)
      const w = shopDayWindow(d, CAL)
      assert.ok(w.gte <= stored && stored < w.lt, d)
      assert.strictEqual(shopDayOf(stored, CAL), d)
      assert.strictEqual(storedShopDay(stored), d)
    }
  })
  test('a span of days runs from the start of the first to the end of the last', () => {
    assert.deepStrictEqual(shopDaysWindow('2033-06-14', '2033-06-16', CAL), { gte: utc('2033-06-14T00:00:00'), lt: utc('2033-06-16T22:00:00') })
  })
})

describe('days written by people and spreadsheets', () => {
  test('a day must be a real date written YYYY-MM-DD', () => {
    for (const ok of ['2033-06-15', '2024-02-29']) assert.strictEqual(isShopDay(ok), true, ok)
    for (const bad of ['2033-6-15', '2033-02-30', '2023-02-29', '2033-06-15T00:00:00Z', '', null, 20330615]) assert.strictEqual(isShopDay(bad), false, String(bad))
    assert.throws(() => shopDayWindow('15/06/2033', CAL), /YYYY-MM-DD/)
  })
  test('an imported date alone stays at 00:00 UTC (the same day under both rules)', () => {
    assert.strictEqual(importedInstant('2033-06-16')!.toISOString(), '2033-06-16T00:00:00.000Z')
    assert.strictEqual(shopDayOf(importedInstant('2033-06-16')!, CAL), '2033-06-16')
    assert.strictEqual(shopDayOf(importedInstant('2033-06-16')!, UTC_DAYS), '2033-06-16')
  })
  test('an imported date with a time is Harare time, so 00:30 lands on its own date after S', () => {
    assert.strictEqual(importedInstant('2033-06-17 00:30')!.toISOString(), '2033-06-16T22:30:00.000Z')
    assert.strictEqual(shopDayOf(importedInstant('2033-06-17 00:30')!, CAL), '2033-06-17')
    assert.strictEqual(importedInstant('2033-06-17T09:15:30')!.toISOString(), '2033-06-17T07:15:30.000Z')
    assert.strictEqual(importedInstant('2033-06-17 24:00'), null)
  })
  test('a value with its own zone, or a Date, is kept as it is', () => {
    assert.strictEqual(importedInstant('2033-06-17T00:30:00.000Z')!.toISOString(), '2033-06-17T00:30:00.000Z')
    const d = new Date('2033-06-17T05:00:00Z')
    assert.strictEqual(importedInstant(d), d)
  })
  test('a spreadsheet date number is a date, its fraction a Harare time', () => {
    // 45000 is 15 March 2023 in spreadsheet days.
    assert.strictEqual(importedInstant(45000)!.toISOString(), '2023-03-15T00:00:00.000Z')
    assert.strictEqual(importedInstant(45000.5)!.toISOString(), '2023-03-15T10:00:00.000Z')
    assert.strictEqual(importedInstant(0), null)
  })
  test('nothing, or words, is no date', () => {
    for (const v of [null, undefined, '', 'next week']) assert.strictEqual(importedInstant(v), null, String(v))
  })
  test('the day is written for the owner without moving it a day in any time zone', () => {
    assert.strictEqual(formatShopDay('2033-06-16'), 'Thursday 16 June 2033')
  })
})
