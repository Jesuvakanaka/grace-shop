// ZP-1120 (MM-15-AC1): unauthenticated, staff, wrong-shop and old (shop-less) sessions cannot read or change any
// marketing record, list or import contacts, or start a job. Every handler under src/app/api/marketing is found on
// disk, so a new route is covered without editing this file. No database row is touched: each request is refused
// before the handler reads anything.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { SignJWT } from 'jose'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120-route-auth-secret-0123456789abcdef'

import { createToken, getJwtSecret } from '../src/lib/auth'
import { currentShopKey, runAsShop } from '../src/lib/shop-key'

const ROOT = path.join(__dirname, '..', 'src', 'app', 'api', 'marketing')
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
type Handler = (req: Request, ctx: unknown) => Promise<Response>

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? routeFiles(p) : e.name === 'route.ts' ? [p] : []
  })
}

// Any dynamic segment ([id], [channel] ...) gets "1".
const ctx = { params: Promise.resolve(new Proxy({}, { get: () => '1' })) }
const req = (method: string, cookie?: string) => new Request('http://localhost/api/marketing/x', {
  method,
  headers: { ...(cookie ? { cookie: `auth-token=${cookie}` } : {}), ...(method === 'GET' || method === 'DELETE' ? {} : { 'content-type': 'application/json' }) },
  body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({ action: 'publish', text: 'x', revision: 1 }),
})

const handlers: { name: string; fn: Handler }[] = []
const saved = { hub: process.env.GRACE_MARKETING_HUB, shop: process.env.GRACE_SHOP_KEY }
let tokens: Record<'staff' | 'otherShop' | 'noShop' | 'owner', string>

before(async () => {
  for (const file of routeFiles(ROOT)) {
    const mod = (await import(file)) as Record<string, unknown>
    for (const m of METHODS) if (typeof mod[m] === 'function') handlers.push({ name: `${m} ${path.relative(ROOT, file)}`, fn: mod[m] as Handler })
  }
  const key = getJwtSecret()
  const sign = (claims: Record<string, unknown>) => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(key)
  tokens = {
    owner: await createToken(1, 'zp1120-owner', 'OWNER'),
    staff: await createToken(2, 'zp1120-staff', 'STAFF'),
    otherShop: await sign({ userId: 3, username: 'zp1120-other', role: 'OWNER', shop: 'another-shop' }),
    noShop: await sign({ userId: 4, username: 'zp1120-old', role: 'OWNER' }),
  }
})
after(() => {
  for (const [k, v] of [['GRACE_MARKETING_HUB', saved.hub], ['GRACE_SHOP_KEY', saved.shop]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
})

async function expectAll(cookie: string | undefined, status: number, error?: string) {
  const wrong: string[] = []
  for (const h of handlers) {
    const res = await h.fn(req(h.name.split(' ')[0], cookie), ctx)
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    if (res.status !== status || (error && body.error !== error)) wrong.push(`${h.name} -> ${res.status} ${body.error ?? ''}`)
  }
  assert.deepStrictEqual(wrong, [])
}

describe('ZP-1120 MM-15-AC1: every marketing API refuses anyone but this shop\'s owner', () => {
  test('the sweep finds the routes (contacts, imports, sync and send jobs included)', () => {
    assert.ok(handlers.length >= 80, `${handlers.length} handlers`)
    for (const n of ['GET contacts/route.ts', 'POST contacts/import/route.ts', 'POST results/sync/route.ts', 'POST broadcasts/[id]/transition/route.ts', 'POST posts/[id]/transition/route.ts', 'POST channels/[id]/sync-products/route.ts', 'GET quick/pieces/route.ts', 'POST quick/lines/route.ts', 'POST quick/send/route.ts']) {
      assert.ok(handlers.some((h) => h.name === n), n)
    }
  })
  test('no sign-in: 401', () => expectAll(undefined, 401, 'Unauthorized'))
  test('a forged or damaged token: 401', () => expectAll('not-a-token', 401, 'Unauthorized'))
  test('staff: 403', () => expectAll(tokens.staff, 403, 'Forbidden'))
  // Multi-store: a sign-in now picks its store (it works only in that store's records). Work already fixed to one store
  // refuses a sign-in for another one.
  test('an owner of another store, where the work is for this store: 403', () =>
    runAsShop('vyra', () => expectAll(tokens.otherShop, 403, 'This sign-in belongs to another store.')))
  test('a session made before sessions named their shop: sign in again (401)', () => expectAll(tokens.noShop, 401, 'Please sign in again.'))
  test('this shop\'s owner, with the hub switched off: 404 everywhere', async () => {
    process.env.GRACE_MARKETING_HUB = 'false'
    try { await expectAll(tokens.owner, 404, 'Not found') } finally { if (saved.hub === undefined) delete process.env.GRACE_MARKETING_HUB; else process.env.GRACE_MARKETING_HUB = saved.hub }
  })
  test('this store\'s owner session is refused for work fixed to a different store', () =>
    runAsShop('second-shop', () => expectAll(tokens.owner, 403, 'This sign-in belongs to another store.')))
})

describe('ZP-1120 MM-15-AC1: the shop key', () => {
  test('defaults to vyra; a bad value fails closed', () => {
    assert.strictEqual(currentShopKey({}), 'vyra')
    assert.strictEqual(currentShopKey({ GRACE_SHOP_KEY: 'vyra-two' }), 'vyra-two')
    assert.throws(() => currentShopKey({ GRACE_SHOP_KEY: 'Not Valid!' }), /GRACE_SHOP_KEY/)
  })
  test('new sessions carry it', async () => {
    const { verifyToken } = await import('../src/lib/auth')
    assert.strictEqual((await verifyToken(await createToken(9, 'x', 'OWNER')))?.shop, 'vyra')
  })
})
