import assert from 'node:assert'
import { test } from 'node:test'
import { SignInLimit, waitWords } from '../src/lib/sign-in-limit'

const from = (ip: string) => new Headers({ 'x-forwarded-for': `made up, ${ip}` })
test('five wrong tries, then one a minute; a right password starts afresh', () => {
  let now = 0; const l = new SignInLimit(() => now), go = (name = 'owner', ip = '1.1.1.1', shop = 'a') => l.take(shop, name, from(ip))
  for (let i = 0; i < 5; i++) assert.ok(go().ok)
  const no = go(); assert.ok(!no.ok && no.seconds === 60); assert.ok(!go(' OWNER ').ok, 'the same person written otherwise')
  assert.ok(go('owner', '2.2.2.2').ok, 'the owner on another connection'); assert.ok(go('owner', '1.1.1.1', 'b').ok, 'another business'); assert.ok(go('helper').ok)
  now += 60_000; const again = go(); assert.ok(again.ok); assert.ok(!go().ok)
  if (again.ok) again.right(); for (let i = 0; i < 5; i++) assert.ok(go().ok)
})
test('signing in well a thousand times is never slowed down', () => {
  const l = new SignInLimit(() => 0); for (let i = 0; i < 1000; i++) { const r = l.take('a', 'owner', from('1.1.1.1')); assert.ok(r.ok); r.right() }
})
test('one stranger at one address cannot keep the owner out, however long', () => {
  let now = 0; const l = new SignInLimit(() => now)
  for (let i = 0; i < 24 * 60 * 4; i++) { now += 15_000; l.take('a', 'owner', from('6.6.6.6')) }
  assert.ok(l.take('a', 'owner', from('1.1.1.1')).ok)
})
test('one address trying many names is slowed down', () => {
  const l = new SignInLimit(() => 0); let ok = 0; for (let i = 0; i < 500; i++) if (l.take('a', `n${i}`, from('6.6.6.6')).ok) ok++; assert.strictEqual(ok, 60)
})
test('the words', () => { assert.match(waitWords(1), /Wait a minute,/); assert.match(waitWords(61), /Wait 2 minutes,/) })
