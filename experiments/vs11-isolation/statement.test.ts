// ZP-1676: what was counted as paid against a made-up account statement (src/lib/plans/statement.ts). No database, no bank.
//   npx tsx --test experiments/vs11-isolation/statement.test.ts
import assert from 'node:assert'
import { test } from 'node:test'
import { matchStatement, readStatement, type Counted } from '@/lib/plans/statement'

const HEAD = 'day,account,amount,currency,reference,state\n'
const bill = (business: string, reference: string, o: Partial<Counted> = {}): Counted => ({ business, what: `bill V-${business.toUpperCase()}-0001`, reference, account: 'ecocash', cents: 5400, currency: 'USD', day: '2027-01-31', ...o })
const hand = (business: string, reference: string): Counted => ({ business, what: 'a website, by hand', reference, account: null, cents: null, currency: null, day: null })
const match = (csv: string, counted: Counted[], accounts = ['ecocash', 'bank']) => matchStatement(readStatement(HEAD + csv), counted, accounts)

test('a statement is read strictly: a line that is not clear stops everything', () => {
  assert.strictEqual(readStatement(`${HEAD}# a note\n2027-01-31, ecocash, 54.00, usd, mp 12 , settled\n`)[0].reference, 'MP12')
  for (const bad of ['x', `${HEAD}2027-01-31,ecocash,54,USD,MP 12,settled`, `${HEAD}31/01/2027,ecocash,54.00,USD,MP 12,settled`, `${HEAD}2027-01-31,ecocash,54.00,USD,MP 12,done`, `${HEAD}2027-01-31,ecocash,54.00,USD,MP 12`, `${HEAD}2027-01-31,ecocash,54.00,USD,.-,settled`]) assert.throws(() => readStatement(bad), /first line|Line 2/)
})

test('every counted payment stands on a settled line of its own', () => {
  const ok = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,bank,15.00,USD,B-77,settled', [bill('moyo', 'MP12'), bill('kuda', 'B77', { account: 'bank', cents: 1500 })])
  assert.deepStrictEqual(ok, { wrong: [], look: [], matched: 2, notJudged: 0 })
})

test('what must stop a person: no line, not arrived yet, gone back, another amount, another currency, another account, one line for two', () => {
  const one = (csv: string, c: Counted[] = [bill('moyo', 'MP12')]) => match(csv, c).wrong
  assert.match(one('')[0], /moyo bill V-MOYO-0001: payment MP12 was counted, and the statement does not show it/)
  assert.match(one('2027-01-31,ecocash,54.00,USD,MP 12,pending')[0], /has not arrived yet \(line 2\)/)
  assert.match(one('2027-01-31,ecocash,54.00,USD,MP 12,reversed')[0], /went back \(line 2\)/)
  assert.match(one('2027-01-31,ecocash,45.00,USD,MP 12,settled')[0], /counted as 54\.00 USD; the statement says 45\.00 USD/)
  assert.match(one('2027-01-31,ecocash,54.00,ZAR,MP 12,settled')[0], /statement says 54\.00 ZAR/)
  assert.match(one('2027-01-31,bank,54.00,USD,MP 12,settled')[0], /does not show it/, 'the same number in another account is not this payment')
  // One line, counted at two businesses (as before the rule of one payment, one business).
  const two = one('2027-01-31,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12'), bill('kuda', 'MP12')]); assert.strictEqual(two.length, 1); assert.match(two[0], /kuda bill[\s\S]*already stands for another counted payment\. One payment, two uses/)
  // A bill and a by-hand line on one statement line.
  const mixed = one('2027-01-31,ecocash,54.00,USD,MP 12,settled', [hand('kuda', 'MP12'), bill('moyo', 'MP12')]); assert.strictEqual(mixed.length, 1); assert.match(mixed[0], /kuda a website, by hand[\s\S]*One payment, two uses/)
  // A line for an account that was not named.
  assert.match(match('2027-01-31,other,54.00,USD,MP 99,settled', [], ['ecocash']).wrong[0], /account other is not one of the accounts named/)
  // An account that is named and has no line at all is not skipped.
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 10,settled', [bill('moyo', 'MP10'), bill('kuda', 'B77', { account: 'bank' })]).wrong[0], /kuda[\s\S]*does not show it/)
})

test('two really different payments with one number (two accounts, two lines): both stand, each on its own line', () => {
  const r = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,bank,54.00,USD,MP 12,settled', [bill('moyo', 'MP12'), bill('kuda', 'MP12', { account: 'bank' })])
  assert.deepStrictEqual([r.wrong, r.matched], [[], 2])
})

test('what a person should look at: money nobody wrote down, another day, by hand, twice in the export, gone back, an account not covered', () => {
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled', []).look[0], /line 2: 54\.00 USD arrived in ecocash as payment MP12, and nobody has written it down/)
  assert.match(match('2027-02-01,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12')]).look[0], /written down for 2027-01-31; the statement says 2027-02-01/)
  const h = match('2027-01-31,bank,15.00,USD,MP 12,settled', [hand('moyo', 'MP12')]); assert.deepStrictEqual([h.wrong, h.matched], [[], 1]); assert.match(h.look[0], /by hand, matched by its number only to line 2 \(bank, 15\.00 USD\)/)
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12')]).look[0], /lines 2 and 3 are exactly alike/)
  const back = match('2027-01-31,ecocash,54.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { returned: true })]); assert.deepStrictEqual([back.wrong, back.look], [[], []])
  assert.match(match('', [bill('moyo', 'MP12', { returned: true })]).wrong[0], /written down as gone back, and the statement shows no payment MP12 going back/)
  const part = match('', [bill('moyo', 'MP12', { account: 'zipit' })], ['ecocash']); assert.deepStrictEqual(part.wrong, []); assert.match(part.look[0], /counted into zipit[\s\S]*NOT JUDGED/)
  // Nothing in any line but numbers of bills and payments, accounts and amounts.
  assert.doesNotMatch(JSON.stringify(match('2027-01-31,ecocash,54.00,USD,MP 12,pending', [bill('moyo', 'MP12')])), /077|@|Example/)
})

// Found by the separate fresh check of 1 Jan 2027.
test('money that arrived and went back (two lines): a payment still counted is WRONG; one written as returned uses up both lines, so nobody else can stand on them', () => {
  const both = '2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,ecocash,54.00,USD,MP 12,reversed'
  const still = match(both, [bill('moyo', 'MP12')]); assert.strictEqual(still.matched, 0); assert.match(still.wrong[0], /arrived \(line 2\) and went back \(line 3\)\. Write it down as returned/)
  const gone = match(both, [bill('moyo', 'MP12', { returned: true })]); assert.deepStrictEqual([gone.wrong, gone.look, gone.matched], [[], [], 0])
  const other = match(both, [bill('moyo', 'MP12', { returned: true }), hand('kuda', 'MP12')]); assert.strictEqual(other.matched, 0); assert.match(other.wrong[0], /kuda a website, by hand[\s\S]*One payment, two uses/)
  // Two payments written as gone back cannot share one line that goes back.
  const two = match('2027-02-01,ecocash,54.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { returned: true }), hand('kuda', 'MP12')].map((c) => ({ ...c, returned: true }))); assert.strictEqual(two.wrong.filter((l) => /shows no payment MP12 going back/.test(l)).length, 1)
})

test('a line that is in the export twice stands for one payment only', () => {
  const r = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12'), hand('kuda', 'MP12')])
  assert.strictEqual(r.matched, 1); assert.match(r.wrong[0], /kuda[\s\S]*One payment, two uses/); assert.match(r.look[0], /lines 2 and 3 are exactly alike/)
})

test('a payment counted into an account that was not named is said to be NOT JUDGED, and counted', () => {
  const r = match('2027-01-31,ecocash,54.00,USD,MP 99,settled', [bill('moyo', 'MP12', { account: 'bank-old' })], ['ecocash'])
  assert.strictEqual(r.notJudged, 1); assert.match(r.look.join('\n'), /counted into bank-old[\s\S]*NOT JUDGED/); assert.strictEqual(r.matched, 0)
})

test('numbers are compared by their letters and digits: a dash or a dot in the statement or in the record makes no difference; a short number can be on a statement', () => {
  assert.deepStrictEqual(match('2027-01-31,ecocash,54.00,USD,MP-12.,settled', [bill('moyo', 'MP12')]).wrong, [])
  assert.deepStrictEqual(match('2027-01-31,ecocash,54.00,USD,A1,settled', [hand('moyo', 'A1')]).wrong, [])
})

// Found by the second separate check of 1 Jan 2027.
test('a line that takes money back and stands for nothing: WRONG when a payment with that number is counted, whatever the amount or account; an amount of nothing is no line', () => {
  const less = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,ecocash,53.00,USD,MP 12,reversed', [bill('moyo', 'MP12')]); assert.strictEqual(less.wrong.length, 1); assert.match(less.wrong[0], /moyo bill[\s\S]*line 3 of the statement takes 53\.00 USD back/)
  const elsewhere = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,bank,54.00,USD,MP 12,reversed', [bill('moyo', 'MP12')]); assert.match(elsewhere.wrong[0], /takes 54\.00 USD back \(bank\)/)
  // Not seen, and said here so: a reversal that carries another number ("REV MP 12") is only a line to look at.
  const renamed = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,ecocash,54.00,USD,REV MP 12,reversed', [bill('moyo', 'MP12')]); assert.deepStrictEqual(renamed.wrong, []); assert.match(renamed.look[0], /line 3[\s\S]*REVMP12 is going back, and nothing that was written down stands on it/)
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,ecocash,9.00,USD,MP 13,pending', [bill('moyo', 'MP12')]).look[0], /line 3[\s\S]*not there yet/)
  assert.throws(() => readStatement(`${HEAD}2027-01-31,ecocash,0.00,USD,MP 12,settled`), /amount of nothing/)
  // Written down as gone back: the money still there, or another amount going back, is for a person to look at.
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12', { returned: true })]).wrong.join('\n'), /shows the money still there \(line 2\)/)
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-02-01,ecocash,50.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { returned: true })]).wrong.join('\n'), /50\.00 USD went back \(line 3\)\. 4\.00 USD is not accounted for/)
})

// Review of checkpoint 22 (1 Jan 2027, 14:38).
test('written down as wholly gone back, and less went back ($15 counted, $1 back): WRONG, with the difference; so is no money going back at all', () => {
  const part = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,1.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { cents: 1500, returned: true })])
  assert.strictEqual(part.wrong.length, 1, JSON.stringify(part)); assert.match(part.wrong[0], /moyo bill[\s\S]*written down as gone back \(15\.00 USD\)[\s\S]*1\.00 USD went back \(line 3\)\. 14\.00 USD is not accounted for/)
  const more = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,16.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { cents: 1500, returned: true })]); assert.strictEqual(more.wrong.length, 1); assert.match(more.wrong[0], /16\.00 USD went back/)
  const other = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,15.00,ZAR,MP 12,reversed', [bill('moyo', 'MP12', { cents: 1500, returned: true })]); assert.strictEqual(other.wrong.length, 1)
  const none = match('2027-01-31,ecocash,15.00,USD,MP 12,settled', [bill('moyo', 'MP12', { cents: 1500, returned: true })]); assert.strictEqual(none.wrong.length, 1); assert.match(none.wrong[0], /written down as gone back[\s\S]*the statement shows the money still there \(line 2\)/)
  const nowhere = match('', [bill('moyo', 'MP12', { cents: 1500, returned: true })]); assert.strictEqual(nowhere.wrong.length, 1); assert.match(nowhere.wrong[0], /shows no payment MP12 going back/)
  // Two lines that together take all of it back are all of it.
  const two = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,10.00,USD,MP 12,reversed\n2027-02-02,ecocash,5.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { cents: 1500, returned: true })]); assert.deepStrictEqual([two.wrong, two.look], [[], []])
  // Exactly all of it: nothing to say.
  assert.deepStrictEqual(match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,15.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { cents: 1500, returned: true })]).wrong, [])
})

test('a day that does not exist, or a day that has not come, is no line', () => {
  for (const day of ['2027-02-31', '2027-02-29', '2027-13-01', '2027-00-10', '2027-04-31', '0000-01-01']) assert.throws(() => readStatement(`${HEAD}${day},ecocash,15.00,USD,MP 12,settled`), /Line 2: .*is not a day/, day)
  assert.strictEqual(readStatement(`${HEAD}2028-02-29,ecocash,15.00,USD,MP 12,settled`)[0].day, '2028-02-29')
  assert.throws(() => readStatement(`${HEAD}2027-03-01,ecocash,15.00,USD,MP 12,settled`, '2027-02-28'), /Line 2: 2027-03-01 has not come yet/)
})

test('written down by hand as gone back (no amount is known): less going back than arrived is WRONG; all of it is a thing to look at', () => {
  const hand = (): Counted => ({ ...bill('moyo', 'MP12', { returned: true }), what: 'by hand', account: null, cents: null, currency: null, day: null })
  const part = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,1.00,USD,MP 12,reversed', [hand()]); assert.strictEqual(part.wrong.length, 1, JSON.stringify(part)); assert.match(part.wrong[0], /15\.00 USD arrived \(line 2\) and 1\.00 USD went back \(line 3\)\. Not all of it went back/)
  const all = match('2027-01-31,ecocash,15.00,USD,MP 12,settled\n2027-02-01,ecocash,15.00,USD,MP 12,reversed', [hand()]); assert.deepStrictEqual(all.wrong, []); assert.strictEqual(all.look.length, 1)
  assert.strictEqual(match('2027-01-31,ecocash,15.00,USD,MP 12,settled', [hand()]).wrong.length, 1)
})
