// ZP-1673: a design the owner tries without saving it (src/lib/websites/look.ts).
import assert from 'node:assert'
import { test } from 'node:test'
import { SignJWT } from 'jose'
import { getJwtSecret } from '@/lib/auth'
import type { Brand } from '@/lib/brand'
import { lookFor, readLook, signLook, withLook, type Look } from '@/lib/websites/look'

const look: Look = { sells: 'other', design: 'technology', mainColour: '#1d5fd1', background: 'white' }
const site = { id: 'tech', host: 'tech.example' }
const token = (claims: object, life: string | number = '30m') => new SignJWT({ purpose: 'website-look', websiteId: 'tech', look, ...claims }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(life).sign(getJwtSecret())

test('a look opens only its own website, until its time is over', async () => {
  const t = await signLook('tech', look)
  assert.deepStrictEqual(await readLook(t, 'tech'), look)
  assert.strictEqual(await readLook(t, 'style'), null)
  assert.strictEqual(await readLook(await token({}, Math.floor(Date.now() / 1000) - 60), 'tech'), null)
  assert.strictEqual(await readLook(t.slice(0, -5) + 'AAAAA', 'tech'), null)
})
test('a sign-in or another signed link is no look, nor is one with a missing or wrong part', async () => {
  assert.deepStrictEqual(await readLook(await token({}), 'tech'), look)
  for (const claims of [{ purpose: 'session' }, { look: { ...look, mainColour: 'red;}' } }, { look: { design: 'technology' } }, { look: null }]) assert.strictEqual(await readLook(await token(claims), 'tech'), null, JSON.stringify(claims))
})
test('the link sets a cookie the page cannot read and goes to the clean address; Stop clears it', async () => {
  const t = await signLook('tech', look)
  const on = await lookFor({ url: `/?look=${t}` }, site); assert.ok('redirect' in on)
  assert.strictEqual(on.redirect.location, '/'); assert.strictEqual(on.redirect['set-cookie'], `vyra_look=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800; Secure`)
  for (const url of ['/?look=off', '/?look=x%0d%0aset-cookie:a']) { const off = await lookFor({ url }, site); assert.ok('redirect' in off); assert.match(off.redirect['set-cookie'], /^vyra_look=; .*Max-Age=0/) }
  assert.deepStrictEqual(await lookFor({ url: '/shop', cookie: `a=b; vyra_look=${t}; c=d` }, site), { look })
  assert.deepStrictEqual(await lookFor({ url: '/shop', cookie: `not_vyra_look=${t}` }, site), { look: null })
  assert.deepStrictEqual(await lookFor({ url: '/api/public/products', cookie: `vyra_look=${t}` }, site), { look: null })
})
test('only the design and colours change, and an ordinary visit changes nothing', () => {
  const brand: Brand = { name: 'Msasa', tagline: 'T', logoKey: null, sells: 'fashion', design: 'immersive' }
  assert.strictEqual(withLook(brand, null), brand)
  assert.deepStrictEqual(withLook(brand, look), { ...brand, sells: 'other', design: 'technology', colours: { mainColour: '#1d5fd1', background: 'white' }, trying: true })
})
