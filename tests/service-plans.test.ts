// ZP-1558, ZP-992: the days of a website that is not paid for, or that its owner stops.
import assert from 'node:assert'
import { test } from 'node:test'
import { doorPage } from '../src/lib/websites/front-door'
import { canKeep, NO_PLAN, planState, type Plan } from '../src/lib/plans/stages'
import { planWords, stopWords } from '../src/lib/plans/words'
import { addShopDays } from '../src/lib/shop-day'

const LAST = '2027-01-31', on = (n: number) => addShopDays(LAST, n)
const paid: Plan = { ...NO_PLAN, paidUntil: LAST }, stopped: Plan = { ...paid, stoppedOn: '2027-01-10' }, trial: Plan = { ...paid, trial: true }
const stages = (p: Plan, days: number[]) => days.map((d) => planState(p, on(d)).stage)

test('overdue: 1 to 7 online, 8 to 30 offline, 31 to 90 stored, then a review', () => {
  assert.deepStrictEqual(stages(paid, [-5, 0, 1, 7, 8, 30, 31, 90, 91, 400]), ['on', 'on', 'grace', 'grace', 'paused', 'paused', 'stored', 'stored', 'review', 'review'])
  assert.deepStrictEqual([0, 7, 8].map((d) => planState(paid, on(d)).online), [true, true, false])
  assert.strictEqual(planState(paid, on(3)).offlineFrom, on(8)); assert.strictEqual(planState(paid, on(3)).keptUntil, on(90))
})
test('stopped by the owner: online to the last paid day, then offline at once; a trial has no late days and is kept 60', () => {
  assert.deepStrictEqual(stages(stopped, [-3, 0, 1, 30, 31, 90, 91]), ['ending', 'ending', 'paused', 'paused', 'stored', 'stored', 'review'])
  assert.deepStrictEqual(stages(trial, [0, 1, 30, 31, 60, 61]), ['on', 'paused', 'paused', 'stored', 'stored', 'review'])
})
test('no plan: always online; stopping it takes effect after today', () => {
  assert.deepStrictEqual(planState(NO_PLAN, LAST), { stage: 'on', online: true, last: null, day: 0, offlineFrom: null, keptUntil: null })
  assert.deepStrictEqual(stages({ ...NO_PLAN, stoppedOn: LAST }, [0, 1]), ['ending', 'paused'])
})
test('the owner takes a stop back alone, but not to get round a payment', () => {
  assert.strictEqual(canKeep(stopped, on(-1)), true); assert.strictEqual(canKeep(stopped, on(7)), true); assert.strictEqual(canKeep(stopped, on(8)), false)
  assert.strictEqual(canKeep(paid, LAST), false); assert.strictEqual(canKeep({ ...NO_PLAN, stoppedOn: LAST }, on(50)), true)
})
test('the words give the right last day, and never say that something will be removed by itself', () => {
  assert.match(planWords(paid, on(-20)).text, /^Paid until 31 January 2027\.$/); assert.strictEqual(planWords(paid, on(-20)).urgent, false)
  assert.strictEqual(planWords(paid, on(-6)).urgent, true); assert.strictEqual(planWords(paid, on(-7)).urgent, false)
  assert.match(planWords(paid, on(1)).text, /until the end of 7 February 2027/)
  assert.match(planWords(paid, on(8)).text, /Offline since 8 February 2027, because it was not paid.*at least 1 May 2027.*no extra charge/)
  assert.match(planWords(paid, on(91)).text, /will write to you before anything is removed/); assert.match(planWords(trial, on(1)).text, /free trial ended/)
  assert.match(stopWords(paid, on(-9)), /until the end of 31 January 2027/); assert.match(stopWords(paid, on(3)), /offline now/)
})
test('the page for customers shows the name safely and does not say why', () => {
  const page = doorPage('<b>Msasa</b> & Co', 'red;x', ['This shop is closed for now.']); assert.match(page, /&#60;b&#62;Msasa/); assert.doesNotMatch(page, /<b>|red;x|paid|payment/i)
})
