// ZP-1647: the codes of code apps, against the published examples of RFC 6238.
import assert from 'node:assert'
import { test } from 'node:test'
import { appLink, codeAt, newSecret, stepAt, stepOf } from '../src/lib/one-time-code'

const RFC = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' // "12345678901234567890"
test('the published examples', () => {
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) assert.strictEqual(codeAt(RFC, stepAt(seconds * 1000)), code)
})
test('30 seconds before and after count, more does not', () => {
  const at = 1_800_000_000_000, s = stepAt(at)
  assert.deepStrictEqual([-2, -1, 0, 1, 2].map((d) => stepOf(RFC, codeAt(RFC, s + d), at)), [null, s - 1, s, s + 1, null])
  for (const bad of ['', '12345', '1234567', 'abcdef', '１２３４５６']) assert.strictEqual(stepOf(RFC, bad, at), null)
})
test('a key is 32 letters of the app alphabet and new each time; names cannot break the link', () => {
  const keys = new Set(Array.from({ length: 200 }, newSecret)); assert.strictEqual(keys.size, 200); for (const k of keys) assert.match(k, /^[A-Z2-7]{32}$/)
  const u = new URL(appLink('Tino: Shoes & Bags?', 'tino', RFC)); assert.strictEqual(u.searchParams.get('secret'), RFC); assert.strictEqual(u.searchParams.get('issuer'), 'Tino  Shoes & Bags?'); assert.ok(u.pathname.endsWith(':tino'))
})
