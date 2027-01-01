// ZP-1676: the two rules by which a payment's number and an account are compared (src/lib/plans/payment-once.ts).
// No database. Cases from the two separate checks of 1 Jan 2027 are marked.
//   npx tsx --test experiments/vs11-isolation/payment-rules.test.ts
import assert from 'node:assert'
import { test } from 'node:test'
import { destinationOf, sameDestination, tidyReference } from '@/lib/plans/payment-once'

const same = (a: string, b: string) => sameDestination(destinationOf(a), destinationOf(b))

test('one payment number, however it is typed', () => {
  for (const typed of ['MP 12', 'mp12', ' Mp  12 ', 'MP-12', 'MP12.', 'Mp.1/2', 'ＭＰ１２', 'MP ١٢', 'MP १२', 'МР12' /* Cyrillic М and Р */, 'ΜΡ12' /* Greek */]) assert.strictEqual(tidyReference(typed), 'MP12', typed)
  assert.strictEqual(tidyReference(' .-/ '), '')
  // Other numbers, on purpose: zeros inside a number count, and so does a word in front.
  for (const other of ['MP0012', 'MP120', 'Ref MP12', 'MP12A', 'NP12']) assert.notStrictEqual(tidyReference(other), 'MP12', other)
})

test('one account, however it is written: taken as the same', () => {
  for (const [a, b] of [
    ['000111', '000 111'], ['000111', 'CBZ 000111'], ['000111', 'Acc. no 000-111'], ['000111', '6101 000111'], ['000111', '000111 branch 6101'], ['000111', '0000111'], ['000111', 'CBZ 2nd Ave 000111'],
    ['0112345678', '6101 0112345678'], ['0112345678', '0112345678 branch 6101'], ['0112345678', 'Acc 0112345678 (CBZ, 2nd floor)'],
    ['077 000 0000', '+263 77 000 0000'], ['0770000000', '263-77-000-0000 (EcoCash 24/7)'], ['0770000000', '٠٧٧٠٠٠٠٠٠٠'], ['0770000000', '０７７０００００００'],
    ['Merchant 12345', 'EcoCash merchant code 12345'], ['Till 42', 'till no. 042'], ['Cash desk', 'CASH-DESK'],
  ] as const) { assert.ok(same(a, b), `${a} / ${b}`); assert.ok(same(b, a), `${b} / ${a}`) }
})

test('accounts that are two: not the same, so a claim is held (not refused) and a person decides', () => {
  for (const [a, b] of [['000111', '000112'], ['0112345678', '0112345679'], ['077 000 0000', '077 000 0001'], ['Till 42', 'Till 43'], ['Cash desk', 'Bank'], ['000111', 'Cash desk']] as const) assert.ok(!same(a, b), `${a} / ${b}`)
})

test('the known price of that: two accounts of which one number is inside the other look the same and are refused', () => {
  for (const [a, b] of [['CBZ 1234567', 'Stanbic 1234567'], ['1234567', '99 1234567'], ['12345', '0771234500']] as const) assert.ok(same(a, b), `${a} / ${b}`)
})
