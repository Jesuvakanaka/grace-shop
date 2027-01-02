// ZP-1676: does what Vyra counted as paid agree with what an account statement shows? Pure: reads and changes nothing, and
// knows no bank. The statement is a small table a person exports or types (made-up data in every test):
//   day,account,amount,currency,reference,state        state: settled | pending | reversed
//   2027-01-31,ecocash,54.00,USD,MP 12,settled
// The lines it returns hold numbers of bills and payments and amounts, never a name or a phone number.
import { tidyReference } from './payment-once'

export interface StatementLine { row: number; day: string; account: string; cents: number; currency: string; reference: string; state: 'settled' | 'pending' | 'reversed' }
/** One thing counted as paid at one business. By hand: only the number is known (account, cents, currency and day are null). */
export interface Counted { business: string; what: string; reference: string; account: string | null; cents: number | null; currency: string | null; day: string | null; returned?: boolean
  /** By hand only: some of the credits this payment bought were paid back (`back` of `of`), so a share of the money went back. */
  part?: { back: number; of: number }
  /** The numbers of the money sent back, when refunds carry their own (a refund may show on the statement under its own number). */
  backRefs?: string[] }
export interface Matched { wrong: string[]; look: string[]; matched: number }

/** `today` (2027-01-31): a line dated later has not happened and is refused. Left out, no line is too late. */
export function readStatement(text: string, today?: string): StatementLine[] {
  // `row` is the line's number in the file as a person sees it (empty lines and # lines are counted, not read).
  const rows = text.split(/\r?\n/).map((l, i) => ({ l: l.trim(), row: i + 1 })).filter((x) => x.l && !x.l.startsWith('#'))
  if (!rows.length || rows[0].l.toLowerCase().replace(/\s/g, '') !== 'day,account,amount,currency,reference,state') throw new Error('The first line must be: day,account,amount,currency,reference,state')
  return rows.slice(1).map(({ l, row }) => {
    const c = l.split(',').map((x) => x.trim())
    if (c.length !== 6) throw new Error(`Line ${row}: six values are needed.`)
    const [day, account, amount, currency, reference, state] = c
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^[a-z0-9-]+$/.test(account) || !/^\d{1,7}\.\d\d$/.test(amount) || !/^[A-Za-z]{3}$/.test(currency) || tidyReference(reference).length < 1 || !['settled', 'pending', 'reversed'].includes(state)) throw new Error(`Line ${row}: write it as 2027-01-31,ecocash,54.00,USD,MP 12,settled`)
    // A day that the calendar has (31 February is written like a day and is none), and not a day still to come.
    const real = new Date(`${day}T00:00:00.000Z`)
    if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== day) throw new Error(`Line ${row}: ${day} is not a day.`)
    if (day < '2000-01-01') throw new Error(`Line ${row}: ${day} is before the year 2000.`)
    if (today && day > today) throw new Error(`Line ${row}: ${day} has not come yet.`)
    if (Number(amount) <= 0) throw new Error(`Line ${row}: an amount of nothing is no payment.`)
    return { row, day, account, cents: Math.round(Number(amount) * 100), currency: currency.toUpperCase(), reference: tidyReference(reference), state: state as StatementLine['state'] }
  })
}

const usd = (cents: number) => (cents / 100).toFixed(2)
/**
 * Every counted payment must stand on a settled line of its own: the same number, and for a bill the same account, amount
 * and currency. One line carries one counted payment. `accounts`: the accounts this statement covers; a payment counted
 * into another account is NOT JUDGED and counted in `notJudged`, so that nobody reads silence as agreement.
 */
export function matchStatement(lines: StatementLine[], counted: Counted[], accounts: string[]): Matched & { notJudged: number } {
  const wrong: string[] = [], look: string[] = [], used = new Set<number>()
  let matched = 0, notJudged = 0
  // A line that is in the export twice, exactly alike, is one line: its copy can stand for nothing.
  const first = new Map<string, number>()
  for (const l of lines) {
    const k = [l.day, l.account, l.cents, l.currency, l.reference, l.state].join('\n'), was = first.get(k)
    if (was === undefined) first.set(k, l.row)
    else { used.add(l.row); look.push(`lines ${was} and ${l.row} are exactly alike. Line ${l.row} is taken as a copy and stands for nothing. See whether the statement was exported twice.`) }
  }
  for (const l of lines) if (!accounts.includes(l.account)) { wrong.push(`line ${l.row}: account ${l.account} is not one of the accounts named for this statement.`); used.add(l.row) }
  const usd2 = (l: StatementLine) => `${usd(l.cents)} ${l.currency}`
  // Bills first (they say everything), then what was written by hand (it can only be matched by its number).
  const order = [...counted].sort((a, b) => Number(a.account === null) - Number(b.account === null))
  for (const c of order) {
    const name = `${c.business} ${c.what}`
    if (c.account !== null && !accounts.includes(c.account)) { notJudged++; look.push(`${name}: counted into ${c.account}, which is not one of the accounts named for this statement. NOT JUDGED.`); continue }
    const same = lines.filter((l) => l.reference === c.reference && (c.account === null || l.account === c.account))
    const free = same.filter((l) => !used.has(l.row))
    const fits = (l: StatementLine) => l.state === 'settled' && (c.cents === null || (l.cents === c.cents && l.currency === c.currency))
    const line = free.find(fits)
    // The line that takes this very money back again, if the statement has one.
    const backOf = (l: StatementLine) => lines.find((x) => !used.has(x.row) && x.state === 'reversed' && x.reference === l.reference && x.account === l.account && x.cents === l.cents && x.currency === l.currency)
    // Money sent back under a number of its own (a part refund written with its refund number) belongs to this payment too.
    const ownBacks = lines.filter((l) => !used.has(l.row) && l.state === 'reversed' && (c.backRefs ?? []).includes(l.reference) && l.reference !== c.reference)
    if (c.part && c.cents === null) {
      // By hand, some of its credits paid back: the same share of the money must have gone back, not more and not less.
      const revs = [...free.filter((l) => l.state === 'reversed'), ...ownBacks], arrived = free.filter((l) => l.state === 'settled')
      for (const l of [...arrived, ...revs]) used.add(l.row)
      const came = arrived.reduce((n, l) => n + l.cents, 0), went = revs.reduce((n, l) => n + l.cents, 0), rows = revs.map((b) => b.row).join(' and '), share = `${c.part.back} of its ${c.part.of} credits`
      if (!arrived.length) wrong.push(`${name}: payment ${c.reference} was counted, and the statement does not show it arriving.`)
      else if (!revs.length) wrong.push(`${name}: ${share} are written down as paid back, and the statement shows nothing going back (line ${arrived[0].row}).`)
      else if (new Set([...arrived, ...revs].map((l) => l.currency)).size > 1) wrong.push(`${name}: ${share} are written down as paid back; the statement shows money going back in another currency (line ${rows}).`)
      else if (revs.some((r) => r.day < arrived[0].day)) wrong.push(`${name}: ${share} are written down as paid back; line ${revs.find((r) => r.day < arrived[0].day)!.row} takes money back before the payment came.`)
      else if (went * c.part.of !== came * c.part.back) wrong.push(`${name}: ${share} are written down as paid back; the statement says ${usd(came)} ${arrived[0].currency} arrived and ${usd(went)} went back (line ${rows}). That is not the same share.`)
      else { matched++; look.push(`${name}: ${share} were paid back; the statement says ${usd(came)} ${arrived[0].currency} arrived and ${usd(went)} went back (line ${rows}), the same share.`) }
      continue
    }
    if (c.returned) {
      // Money that came and went back. ALL of it must have gone back, after it came.
      const revs = [...free.filter((l) => l.state === 'reversed'), ...ownBacks], arrived = free.filter((l) => l.state === 'settled')
      if (c.cents === null) {
        // Written down by hand, so without an amount: everything that arrived under this number is the measure.
        for (const l of [...arrived, ...revs]) used.add(l.row)
        const came = arrived.reduce((n, l) => n + l.cents, 0), went = revs.reduce((n, l) => n + l.cents, 0), rows = revs.map((b) => b.row).join(' and ')
        if (!revs.length) wrong.push(arrived.length ? `${name}: written down as gone back, and the statement shows the money still there (line ${arrived[0].row}) and nothing going back.` : `${name}: written down as gone back, and the statement shows no payment ${c.reference} going back.`)
        else if (arrived.length && (came !== went || new Set([...arrived, ...revs].map((l) => l.currency)).size > 1)) wrong.push(`${name}: written down by hand as gone back; the statement says ${arrived.map(usd2).join(' and ')} arrived (line ${arrived.map((l) => l.row).join(' and ')}) and ${revs.map(usd2).join(' and ')} went back (line ${rows}). Not all of it went back.`)
        else look.push(`${name}: written down by hand as gone back; the statement says ${revs.map(usd2).join(' and ')} went back (line ${rows}). See that it is all of it.`)
        continue
      }
      // Another arrival under the same number (another business's, or one nobody wrote down) keeps the line that takes
      // exactly its own amount back: that line cannot make this payment's return look whole.
      const others = arrived.filter((l) => l !== line), theirs = new Set<number>()
      for (const o of others) { const r = revs.find((x) => !theirs.has(x.row) && x.cents === o.cents && x.currency === o.currency); if (r) theirs.add(r.row) }
      const backs = revs.filter((r) => !theirs.has(r.row)), rows = backs.map((b) => b.row).join(' and ')
      if (line) used.add(line.row)
      for (const b of backs) used.add(b.row)
      const since = line?.day ?? c.day, early = since ? backs.find((b) => b.day < since) : undefined
      const sum = backs.reduce((n, b) => n + b.cents, 0), odd = backs.find((b) => b.currency !== c.currency), stray = !line ? others.find((o) => !revs.some((r) => theirs.has(r.row) && r.cents === o.cents && r.currency === o.currency)) : undefined
      if (!backs.length) wrong.push(line ? `${name}: written down as gone back, and the statement shows the money still there (line ${line.row}) and nothing going back.` : `${name}: written down as gone back, and the statement shows no payment ${c.reference} going back.`)
      else if (odd) wrong.push(`${name}: written down as gone back (${usd(c.cents)} ${c.currency}); the statement says ${usd2(odd)} went back (line ${odd.row}), in another currency.`)
      else if (sum !== c.cents) wrong.push(`${name}: written down as gone back (${usd(c.cents)} ${c.currency}); the statement says ${usd(sum)} ${c.currency} went back (line ${rows}). ${usd(Math.abs(c.cents - sum))} ${c.currency} is not accounted for.`)
      else if (early) wrong.push(`${name}: written down as gone back; line ${early.row} takes money back on ${early.day}, before the payment came (${since}). That is not this payment.`)
      else if (stray) wrong.push(`${name}: counted as ${usd(c.cents)} ${c.currency} and written down as gone back; the statement says ${usd2(stray)} arrived (line ${stray.row}).`)
      continue
    }
    if (line) {
      used.add(line.row)
      const back = backOf(line)
      if (back) { used.add(back.row); wrong.push(`${name}: payment ${c.reference} was counted; the statement says it arrived (line ${line.row}) and went back (line ${back.row}). Write it down as returned.`); continue }
      matched++
      if (c.day !== null && line.day !== c.day) look.push(`${name}: payment ${c.reference} is written down for ${c.day}; the statement says ${line.day} (line ${line.row}).`)
      if (c.account === null) look.push(`${name}: written down by hand, matched by its number only to line ${line.row} (${line.account}, ${usd2(line)}). See that the amount is right.`)
      continue
    }
    const other = free[0] ?? same[0]
    if (!other) wrong.push(`${name}: payment ${c.reference} was counted, and the statement does not show it.`)
    else if (used.has(other.row)) wrong.push(`${name}: payment ${c.reference} was counted, and line ${other.row} of the statement already stands for another counted payment. One payment, two uses.`)
    else if (other.state === 'pending') wrong.push(`${name}: payment ${c.reference} was counted, and the statement says it has not arrived yet (line ${other.row}).`)
    else if (other.state === 'reversed') wrong.push(`${name}: payment ${c.reference} was counted, and the statement says it went back (line ${other.row}). Write it down as returned.`)
    else wrong.push(`${name}: payment ${c.reference} was counted as ${usd(c.cents!)} ${c.currency}; the statement says ${usd2(other)} (line ${other.row}).`)
  }
  // A line that takes money back, or money not yet there, that stands for nothing above: if a payment with that number
  // is counted (whatever the account or amount), something went back that is still counted.
  for (const l of lines) if (!used.has(l.row) && l.state !== 'settled') {
    const hit = counted.find((c) => !c.returned && c.reference === l.reference)
    if (l.state === 'reversed' && hit) wrong.push(`${hit.business} ${hit.what}: payment ${l.reference} is counted, and line ${l.row} of the statement takes ${usd2(l)} back (${l.account}). See how much of it is still there.`)
    else look.push(`line ${l.row}: ${usd2(l)} in ${l.account} as payment ${l.reference} is ${l.state === 'reversed' ? 'going back' : 'not there yet'}, and nothing that was written down stands on it.`)
    used.add(l.row)
  }
  for (const l of lines) if (!used.has(l.row) && l.state === 'settled') look.push(`line ${l.row}: ${usd2(l)} arrived in ${l.account} as payment ${l.reference}, and nobody has written it down.`)
  return { wrong, look, matched, notJudged }
}
