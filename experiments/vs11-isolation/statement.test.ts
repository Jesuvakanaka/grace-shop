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
  for (const bad of ['x', `${HEAD}2027-01-31,ecocash,54,USD,MP 12,settled`, `${HEAD}31/01/2027,ecocash,54.00,USD,MP 12,settled`, `${HEAD}2027-01-31,ecocash,54.00,USD,MP 12,done`, `${HEAD}2027-01-31,ecocash,54.00,USD,MP 12`, `${HEAD}2027-01-31,ecocash,54.00,USD,x,settled`]) assert.throws(() => readStatement(bad), /first line|Line 2/)
})

test('every counted payment stands on a settled line of its own', () => {
  const ok = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,bank,15.00,USD,B-77,settled', [bill('moyo', 'MP12'), bill('kuda', 'B-77', { account: 'bank', cents: 1500 })])
  assert.deepStrictEqual(ok, { wrong: [], look: [], matched: 2 })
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
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 10,settled', [bill('moyo', 'MP10'), bill('kuda', 'B-77', { account: 'bank' })]).wrong[0], /kuda[\s\S]*does not show it/)
})

test('two really different payments with one number (two accounts, two lines): both stand, each on its own line', () => {
  const r = match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,bank,54.00,USD,MP 12,settled', [bill('moyo', 'MP12'), bill('kuda', 'MP12', { account: 'bank' })])
  assert.deepStrictEqual([r.wrong, r.matched], [[], 2])
})

test('what a person should look at: money nobody wrote down, another day, by hand, twice in the export, gone back, an account not covered', () => {
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled', []).look[0], /line 2: 54\.00 USD arrived in ecocash as payment MP12, and nobody has written it down/)
  assert.match(match('2027-02-01,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12')]).look[0], /written down for 2027-01-31; the statement says 2027-02-01/)
  const h = match('2027-01-31,bank,15.00,USD,MP 12,settled', [hand('moyo', 'MP12')]); assert.deepStrictEqual([h.wrong, h.matched], [[], 1]); assert.match(h.look[0], /by hand, matched by its number only to line 2 \(bank, 15\.00 USD\)/)
  assert.match(match('2027-01-31,ecocash,54.00,USD,MP 12,settled\n2027-01-31,ecocash,54.00,USD,MP 12,settled', [bill('moyo', 'MP12')]).look[0], /lines 2 and 3: the same payment number MP12 twice in one account/)
  const back = match('2027-01-31,ecocash,54.00,USD,MP 12,reversed', [bill('moyo', 'MP12', { returned: true })]); assert.deepStrictEqual([back.wrong, back.look], [[], []])
  assert.match(match('', [bill('moyo', 'MP12', { returned: true })]).look[0], /written down as gone back, and the statement shows no payment MP12 going back/)
  const part = match('', [bill('moyo', 'MP12', { account: 'zipit' })], ['ecocash']); assert.deepStrictEqual(part.wrong, []); assert.match(part.look[0], /counted into zipit, which this statement does not cover/)
  // Nothing in any line but numbers of bills and payments, accounts and amounts.
  assert.doesNotMatch(JSON.stringify(match('2027-01-31,ecocash,54.00,USD,MP 12,pending', [bill('moyo', 'MP12')])), /077|@|Example/)
})
