// ZP-1686, ZP-1690: what the Day Closing screen says before a day is locked. Pure, so the wording is tested without a browser.
import { formatUsd, type ClosingDayRecord } from './day-records'
import { formatShopDay } from './shop-day'

/** The amount typed as the count, or null when it is empty or not an amount of zero or more. */
export function typedCount(text: string): number | null {
  const n = Number(text)
  return text.trim() && Number.isFinite(n) && n >= 0 ? n : null
}

/** What Close Day still needs, as one line, or null when nothing is missing. */
export function closingNeeds(count: string, signOffName: string): string | null {
  const needs = [
    ...(typedCount(count) === null ? ['the cash counted (0 for an empty till)'] : []),
    ...(signOffName.trim() ? [] : ['the manager’s name']),
  ]
  return needs.length ? `To close the day, enter ${needs.join(' and ')}.` : null
}

/** Shown when a sale or payment moved the expected cash after the count, so the old count cannot be signed off. */
export function countAgainMessage(oldCount: number | null): string {
  if (oldCount === null) return 'The day’s figures have just changed. The day is still open. Check the new figures, then count the cash and enter it.'
  return `The day’s figures changed after the cash was counted. The day is still open. The earlier count was ${formatUsd(oldCount)}. Check the new figures, count the cash again and enter it.`
}

/** The question asked before a day is locked for good. */
export function closeQuestion(day: string, expected: number, count: number): { title: string; message: string } {
  const diff = Math.round(count * 100) - Math.round(expected * 100)
  const result = diff === 0 ? 'The till matches.'
    : diff < 0 ? `The till is short by ${formatUsd(-diff / 100)}.` : `The till is over by ${formatUsd(diff / 100)}.`
  return {
    title: `Close ${formatShopDay(day)}?`,
    message: `Expected cash is ${formatUsd(expected)} and you counted ${formatUsd(count)}. ${result} Once the day is closed it cannot be changed or opened again.`,
  }
}

/** Shown when someone else closed the day first. */
export function closedByOther(record: ClosingDayRecord): string {
  const who = record.signOffName?.trim()
  return `This day was already closed${who ? ` and signed by ${who}` : ''}. The signed figures are shown below, and nothing you typed was saved.`
}
