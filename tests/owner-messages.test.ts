// ZP-1668: which messages an owner gets, on which day, and never twice.
import assert from 'node:assert'
import { test } from 'node:test'
import { letter, messagesDue, type Facts } from '../src/lib/plans/messages'
import { NO_PLAN, type Plan } from '../src/lib/plans/stages'
import { addShopDays } from '../src/lib/shop-day'

const LAST = '2027-01-31', on = (n: number) => addShopDays(LAST, n), paid: Plan = { ...NO_PLAN, paidUntil: LAST }
const site = (plan: Plan, more = {}) => ({ service: 'website:a', name: 'Style', open: true, privateDays: 0, plan, ...more })
const due = (n: number, plan = paid, more: Partial<Facts> = {}, w = {}) => messagesDue({ today: on(n), websites: [site(plan, w)], payments: [], ...more })
const kinds = (days: number[], plan = paid, w = {}) => days.map((d) => due(d, plan, {}, w).map((m) => m.kind).join())

test('one message for each step, and nothing while all is well', () => {
  assert.deepStrictEqual(kinds([-30, -7, -6, 0, 1, 7, 8, 76, 77, 90, 91]), ['', '', 'soon', 'soon', 'late', 'late', 'offline', 'offline', 'kept', 'kept', 'review'])
  assert.deepStrictEqual(kinds([-6, 0, 1, 46, 47, 60, 61], { ...paid, trial: true }), ['soon', 'soon', 'offline', 'offline', 'kept', 'kept', 'review'])
  assert.deepStrictEqual(kinds([-3, 1], { ...paid, stoppedOn: '2027-01-10' }), ['stopping', 'offline'])
  assert.deepStrictEqual(kinds([91], paid, { hold: true }), ['']); assert.deepStrictEqual(kinds([500], NO_PLAN), [''])
})
test('the same step keeps its key from day to day; a new period has a new one', () => {
  assert.strictEqual(due(-6)[0].key, due(0)[0].key); assert.strictEqual(due(1)[0].key, due(7)[0].key)
  assert.notStrictEqual(due(0)[0].key, messagesDue({ today: '2027-02-28', websites: [site({ ...paid, paidUntil: '2027-02-28' })], payments: [] })[0].key)
})
test('a payment is confirmed for a week, only the newest, and ends the reminder', () => {
  const p = (id: number, day: string, amount: string | null = 'USD 30.00') => ({ id, service: 'website:a', day, paidUntil: '2027-02-28', amount }), now: Plan = { ...paid, paidUntil: '2027-02-28' }
  const [m, ...rest] = due(0, now, { payments: [p(1, on(-1)), p(2, on(0)), { ...p(3, on(0)), service: 'website:b' }] })
  assert.strictEqual(rest.length, 0); assert.strictEqual(m.key, 'website:a:paid:2'); assert.strictEqual(m.text, 'Thank you. We received USD 30.00. Style is paid until 28 February 2027.')
  assert.doesNotMatch(due(0, now, { payments: [p(1, on(0), null)] })[0].text, /received/); assert.strictEqual(due(9, now, { payments: [p(1, on(0))] }).length, 0)
})
test('a private website: help after 30 days, and no word about paying', () => {
  assert.deepStrictEqual([29, 30, 90].map((privateDays) => due(5, paid, {}, { open: false, privateDays }).map((m) => m.key).join()), ['', 'website:a:private:30', 'website:a:private:30'])
})
test('visits of its own website from 90%, once a month, and nobody is frightened', () => {
  const use = (used: number) => ({ use: { websites: { 'website:a': { visits: { used, limit: 1000 } }, 'website:b': { visits: { used: 5000, limit: 1000 } } }, storageGb: null } })
  assert.strictEqual(due(-20, paid, use(899)).length, 0); const [m] = due(-20, paid, use(1200)); assert.strictEqual(m.key, 'website:a:visits:2027-01'); assert.match(m.text, /^1,200 of 1,000 visits.*Nothing closes and nothing extra is charged/)
})
test('the words to send name the owner and the website', () => {
  assert.match(letter('Tendai', due(1)[0]), /^Hello Tendai, this is Vyra\.\n\n\*Style: payment is late\*\nIt was paid until 31 January 2027\./)
})
