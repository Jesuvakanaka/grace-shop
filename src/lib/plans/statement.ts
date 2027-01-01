// ZP-1676: does what Vyra counted as paid agree with what an account statement shows? Pure: reads and changes nothing, and
// knows no bank. The statement is a small table a person exports or types (made-up data in every test):
//   day,account,amount,currency,reference,state        state: settled | pending | reversed
//   2027-01-31,ecocash,54.00,USD,MP 12,settled
// The lines it returns hold numbers of bills and payments and amounts, never a name or a phone number.
import { tidyReference } from './payment-once'

export interface StatementLine { row: number; day: string; account: string; cents: number; currency: string; reference: string; state: 'settled' | 'pending' | 'reversed' }
/** One thing counted as paid at one business. By hand: only the number is known (account, cents, currency and day are null). */
export interface Counted { business: string; what: string; reference: string; account: string | null; cents: number | null; currency: string | null; day: string | null; returned?: boolean }
export interface Matched { wrong: string[]; look: string[]; matched: number }

export function readStatement(text: string): StatementLine[] {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  if (!rows.length || rows[0].toLowerCase().replace(/\s/g, '') !== 'day,account,amount,currency,reference,state') throw new Error('The first line must be: day,account,amount,currency,reference,state')
  return rows.slice(1).map((l, i) => {
    const c = l.split(',').map((x) => x.trim()), row = i + 2
    if (c.length !== 6) throw new Error(`Line ${row}: six values are needed.`)
    const [day, account, amount, currency, reference, state] = c
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^[a-z0-9-]+$/.test(account) || !/^\d{1,7}\.\d\d$/.test(amount) || !/^[A-Za-z]{3}$/.test(currency) || tidyReference(reference).length < 4 || !['settled', 'pending', 'reversed'].includes(state)) throw new Error(`Line ${row}: write it as 2027-01-31,ecocash,54.00,USD,MP 12,settled`)
    return { row, day, account, cents: Math.round(Number(amount) * 100), currency: currency.toUpperCase(), reference: tidyReference(reference), state: state as StatementLine['state'] }
  })
}

const usd = (cents: number) => (cents / 100).toFixed(2)
/**
 * Every counted payment must stand on a settled line of its own: the same number, and for a bill the same account, amount
 * and currency. One line carries one counted payment. `accounts`: the accounts this statement covers; a payment counted
 * into another account is not judged here, only named.
 */
export function matchStatement(lines: StatementLine[], counted: Counted[], accounts: string[]): Matched {
  const wrong: string[] = [], look: string[] = [], used = new Set<number>()
  let matched = 0
  const twice = new Map<string, number[]>()
  for (const l of lines) { const k = `${l.reference}\n${l.account}\n${l.state}`; twice.set(k, [...(twice.get(k) ?? []), l.row]) }
  for (const [k, rows] of twice) if (rows.length > 1 && k.endsWith('settled')) look.push(`lines ${rows.join(' and ')}: the same payment number ${k.split('\n')[0]} twice in one account. See whether the statement was exported twice.`)
  // Bills first (they say everything), then what was written by hand (it can only be matched by its number).
  const order = [...counted].sort((a, b) => Number(a.account === null) - Number(b.account === null))
  for (const c of order) {
    const name = `${c.business} ${c.what}`
    if (c.account !== null && !accounts.includes(c.account)) { look.push(`${name}: counted into ${c.account}, which this statement does not cover.`); continue }
    const same = lines.filter((l) => l.reference === c.reference && (c.account === null || l.account === c.account))
    const free = same.filter((l) => !used.has(l.row))
    const fits = (l: StatementLine) => l.state === 'settled' && (c.cents === null || (l.cents === c.cents && l.currency === c.currency))
    const line = free.find(fits)
    if (c.returned) { const back = same.find((l) => l.state === 'reversed'); if (!back) look.push(`${name}: written down as gone back, and the statement shows no payment ${c.reference} going back.`); else used.add(back.row); continue }
    if (line) {
      used.add(line.row); matched++
      if (c.day !== null && line.day !== c.day) look.push(`${name}: payment ${c.reference} is written down for ${c.day}; the statement says ${line.day} (line ${line.row}).`)
      if (c.account === null) look.push(`${name}: written down by hand, matched by its number only to line ${line.row} (${line.account}, ${usd(line.cents)} ${line.currency}).`)
      continue
    }
    const other = free[0] ?? same[0]
    if (!other) wrong.push(`${name}: payment ${c.reference} was counted, and the statement does not show it.`)
    else if (used.has(other.row)) wrong.push(`${name}: payment ${c.reference} was counted, and line ${other.row} of the statement already stands for another counted payment. One payment, two uses.`)
    else if (other.state === 'pending') wrong.push(`${name}: payment ${c.reference} was counted, and the statement says it has not arrived yet (line ${other.row}).`)
    else if (other.state === 'reversed') wrong.push(`${name}: payment ${c.reference} was counted, and the statement says it went back (line ${other.row}). Write it down as returned.`)
    else wrong.push(`${name}: payment ${c.reference} was counted as ${usd(c.cents!)} ${c.currency}; the statement says ${usd(other.cents)} ${other.currency} (line ${other.row}).`)
  }
  for (const l of lines) if (!accounts.includes(l.account)) wrong.push(`line ${l.row}: account ${l.account} is not one of the accounts named for this statement.`)
  for (const l of lines) if (!used.has(l.row) && l.state === 'settled') look.push(`line ${l.row}: ${usd(l.cents)} ${l.currency} arrived in ${l.account} as payment ${l.reference}, and nobody has written it down.`)
  return { wrong, look, matched }
}
