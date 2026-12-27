// ZP-975: real requests against real, separate Postgres databases. Nothing is mocked.
//   node --import tsx --test experiments/vs11-isolation/isolation.test.ts
import assert from 'node:assert'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createApp } from './app'
import { openDb, picture, setup, teardown, type State } from './fixture'

let state: State
let app: ReturnType<typeof createApp>
let control: PrismaClient, a: PrismaClient, b: PrismaClient
const B_ONLY = /Linen shirt|Work shirt|Travel pouch|Jacaranda/
const A_ONLY = /wrap dress|Sling pouch|carry pouch|Nova X|Msasa|charger/i

type Reply = { status: number; text: string; bytes: Buffer; headers: http.IncomingHttpHeaders }
async function call(host: string, path: string, o: { as?: string; form?: Record<string, string> | FormData; headers?: Record<string, string>; on?: typeof app } = {}): Promise<Reply> {
  const body = o.form ? new Response(o.form instanceof FormData ? o.form : new URLSearchParams(o.form)) : null
  const payload = body ? Buffer.from(await body.arrayBuffer()) : null
  const port = ((o.on ?? app).server.address() as AddressInfo).port
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: payload ? 'POST' : 'GET', headers: {
      host, ...(o.as ? { cookie: `vs11=${state.sessions[o.as] ?? o.as}` } : {}), ...(payload ? { 'content-type': body!.headers.get('content-type')!, 'content-length': payload.length } : {}), ...o.headers } }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (d) => parts.push(d)).on('end', () => { const bytes = Buffer.concat(parts); resolve({ status: res.statusCode!, text: bytes.toString(), bytes, headers: res.headers }) })
    })
    req.on('error', reject).end(payload ?? undefined)
  })
}
const listen = (x: typeof app) => new Promise<void>((r) => x.server.listen(0, '127.0.0.1', r))
const photos = (html: string) => [...html.matchAll(/\/media\/[a-f0-9]{32}\.webp/g)].map((m) => m[0])
const stock = async (db: PrismaClient) => (await db.product.findMany({ orderBy: { id: 'asc' } })).map((p) => [p.id, p.productName, p.currentQuantity])

before(async () => {
  state = await setup()
  app = createApp(state)
  await listen(app)
  control = openDb(state.controlUrl); a = openDb(state.businessUrls.a); b = openDb(state.businessUrls.b)
})
after(async () => {
  await Promise.all([control, a, b].map((d) => d?.$disconnect()))
  await app?.close()
  await teardown()
})

describe('one business, two sites', () => {
  test('the shared product has a different price, title and photo on each site', async () => {
    const [a1, a2] = [await call('a1.localhost', '/'), await call('a2.localhost', '/')]
    assert.match(a1.text, /Sling pouch, rose/); assert.match(a1.text, /\$14\.00/)
    assert.match(a2.text, /Phone carry pouch/); assert.match(a2.text, /\$9\.50/)
    assert.doesNotMatch(a1.text, /Nova X|carry pouch|Msasa Tech/); assert.doesNotMatch(a2.text, /dress|Sling|Msasa Style/)
    assert.deepStrictEqual(photos(a1.text).filter((p) => photos(a2.text).includes(p)), [])
    for (const [host, html] of [['a1.localhost', a1.text], ['a2.localhost', a2.text]]) for (const p of photos(html)) assert.strictEqual((await call(host, p)).status, 200)
  })
  test('withdrawing it from A1 leaves A2 and the stock count alone', async () => {
    const [before, other] = [await stock(a), (await call('a2.localhost', '/')).text]
    assert.strictEqual((await call('a1.localhost', '/admin/offers/2/withdraw', { as: 'a-staff', form: { x: '1' } })).status, 200)
    assert.doesNotMatch((await call('a1.localhost', '/')).text, /Sling pouch/)
    assert.strictEqual((await call('a2.localhost', '/')).text, other)
    assert.deepStrictEqual(await stock(a), before)
    await a.$executeRaw`UPDATE vs11_offer SET live = true`
  })
  test('a price change on A2 does not change A1', async () => {
    assert.strictEqual((await call('a2.localhost', '/admin/offers/2/price', { as: 'a-owner', form: { price: '10.25' } })).status, 200)
    assert.match((await call('a2.localhost', '/')).text, /\$10\.25/)
    assert.match((await call('a1.localhost', '/')).text, /\$14\.00/)
  })
})

describe('WhatsApp enquiry preview', () => {
  test('several products go to the right shop, and nothing is stored or taken from stock', async () => {
    const before = await stock(a)
    for (const [host, number, form, items] of [
      ['a1.localhost', '263770000001', 'item=1&item=2&size-1=M', [/Plum wrap dress, size M, \$38\.00/, /Sling pouch, rose, \$14\.00/]],
      ['a2.localhost', '263770000002', 'item=3&item=4', [/Nova X, 8 GB \/ 256 GB, new, \$219\.00/, /30 W USB-C charger, \$12\.00/]],
      ['b1.localhost', '263770000003', 'item=1&item=2&size-1=L', [/Linen shirt, lilac, size L, \$25\.00/, /Travel pouch, \$17\.00/]],
    ] as const) {
      const fd = new FormData()
      for (const [k, v] of new URLSearchParams(form)) fd.append(k, v)
      const r = await call(host, '/enquiry', { form: fd })
      assert.strictEqual(r.status, 200)
      const href = /data-link href="([^"]+)"/.exec(r.text)![1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      const link = new URL(href)
      assert.strictEqual(link.host + link.pathname, `wa.me/${number}`)
      for (const i of items) assert.match(link.searchParams.get('text')!, i)
    }
    assert.deepStrictEqual(await stock(a), before)
    assert.strictEqual(await a.sale.count(), 0); assert.strictEqual(await a.marketingEnquiry.count(), 0)
  })
  test("a product that is only on the other site is refused", async () => {
    assert.strictEqual((await call('a1.localhost', '/enquiry', { form: { item: '3' } })).status, 400)
  })
})

describe('addresses', () => {
  test('an unknown, missing or switched-off address shows no shop', async () => {
    for (const h of ['unknown.localhost', 'localhost', '127.0.0.1', 'a1.localhost.evil.example', 'www.a1.localhost', "a1.localhost' OR 1=1"]) {
      const r = await call(h, '/')
      assert.ok(r.status === 404 || r.status === 400, `${h}: ${r.status}`)
      assert.doesNotMatch(r.text, A_ONLY); assert.doesNotMatch(r.text, B_ONLY)
    }
    await control.$executeRaw`UPDATE site SET live = false WHERE site_key = 'a2'`
    assert.strictEqual((await call('a2.localhost', '/')).status, 404)
    assert.strictEqual((await call('a1.localhost', '/')).status, 200)
    await control.$executeRaw`UPDATE site SET live = true WHERE site_key = 'a2'`
  })
  test('a forwarded address, full address or query cannot change the shop', async () => {
    for (const [path, headers] of [['/', { 'x-forwarded-host': 'a1.localhost', forwarded: 'host=a1.localhost' }], ['/?site=a1&business=a', {}], ['http://a1.localhost/', {}], ['//a1.localhost/', {}]] as const) {
      const r = await call('b1.localhost', path, { headers })
      assert.ok(r.status < 500, `${path}: ${r.status}`)
      assert.doesNotMatch(r.text, A_ONLY, path)
    }
  })
})

describe('B trying to reach A', () => {
  test("B's sign-in is refused on every back office address of A, and A's on B", async () => {
    const before = await stock(a)
    for (const [who, host] of [['b-owner', 'a1.localhost'], ['b-owner', 'a2.localhost'], ['a-owner', 'b1.localhost']]) {
      for (const p of ['/admin', '/admin/new', '/admin/export.csv', '/admin/jobs/1']) assert.strictEqual((await call(host, p, { as: who })).status, 403, `${who} ${host}${p}`)
      for (const p of ['/admin/products', '/admin/offers/1/withdraw', '/admin/offers/1/price', '/admin/jobs/export']) assert.strictEqual((await call(host, p, { as: who, form: { price: '1' } })).status, 403, `${who} ${host}${p}`)
    }
    assert.deepStrictEqual(await stock(a), before)
  })
  test('the same record number changes only your own record', async () => {
    const mine = await a.$queryRaw`SELECT * FROM vs11_offer ORDER BY 1, 2`
    assert.strictEqual((await call('b1.localhost', '/admin/offers/1/price', { as: 'b-owner', form: { price: '26' } })).status, 200)
    assert.deepStrictEqual(await a.$queryRaw`SELECT * FROM vs11_offer ORDER BY 1, 2`, mine)
    assert.strictEqual((await call('b1.localhost', '/admin/offers/4/withdraw', { as: 'b-owner', form: { x: '1' } })).status, 404) // only A has a record 4
  })
  test('search and export hold only your own records', async () => {
    assert.deepStrictEqual(JSON.parse((await call('b1.localhost', '/search?q=dress')).text), [])
    const all = (await call('b1.localhost', '/search?q=')).text
    assert.match(all, B_ONLY); assert.doesNotMatch(all, A_ONLY)
    const csv = (await call('b1.localhost', '/admin/export.csv', { as: 'b-owner' })).text
    assert.strictEqual(csv.split('\n').length, 1 + (await b.product.count())); assert.doesNotMatch(csv, /dress|Nova|Charger/)
  })
  test("photos: A's are not served on B, and a photo both hold comes from each one's own folder", async () => {
    const [a1, b1] = [photos((await call('a1.localhost', '/')).text), photos((await call('b1.localhost', '/')).text)]
    const shared = a1.filter((p) => b1.includes(p))
    assert.strictEqual(shared.length, 1) // the pouch: identical bytes on purpose
    for (const p of a1.filter((x) => !shared.includes(x))) assert.strictEqual((await call('b1.localhost', p)).status, 404)
    const { LocalImageStorage } = await import('../../src/lib/storage/local')
    const key = `products/${shared[0].split('/').pop()}`
    const store = new LocalImageStorage(`${state.mediaRoot}/b`)
    const original = (await call('b1.localhost', shared[0])).bytes
    await store.delete(key)
    assert.strictEqual((await call('b1.localhost', shared[0])).status, 404)
    assert.strictEqual((await call('a1.localhost', shared[0])).status, 200)
    await store.put(key, original)
  })
  test('queued jobs read only their own business, and results cannot be fetched by another', async () => {
    const mine = JSON.parse((await call('a1.localhost', '/admin/jobs/export', { as: 'a-owner', form: { x: '1' } })).text).id
    const theirs = JSON.parse((await call('b1.localhost', '/admin/jobs/export', { as: 'b-owner', form: { x: '1' } })).text).id
    // Tampered jobs: B's business with A's site, and B's owner asking for A.
    const bad = await control.$queryRaw<{ id: number }[]>`INSERT INTO job (business_id, site_key, requested_by, kind) VALUES ('b','a1','b-owner','EXPORT'), ('a','a1','b-owner','EXPORT') RETURNING id`
    await app.runJobs()
    assert.strictEqual((await call('b1.localhost', `/admin/jobs/${mine}`, { as: 'b-owner' })).status, 404)
    const done = JSON.parse((await call('b1.localhost', `/admin/jobs/${theirs}`, { as: 'b-owner' })).text)
    assert.strictEqual(done.status, 'DONE'); assert.match(done.result, /Linen shirt/); assert.doesNotMatch(done.result, /dress|Nova/)
    for (const { id } of bad) assert.deepStrictEqual((await control.$queryRaw<{ status: string }[]>`SELECT status FROM job WHERE id = ${id}`)[0].status, 'REFUSED')
  })
  test("Postgres itself refuses B's login on A's database, and the shared login on both", async () => {
    for (const [from, to] of [[state.businessUrls.b, 'vs11_spike_a'], [state.businessUrls.a, 'vs11_spike_b'], [state.controlUrl, 'vs11_spike_a'], [state.businessUrls.b, 'vs11_spike_control']]) {
      const u = new URL(from); u.pathname = `/${to}`
      const db = openDb(u.toString())
      await assert.rejects(db.$queryRaw`SELECT 1`, /denied access|permission denied/i)
      await db.$disconnect()
    }
  })
})

describe('people', () => {
  test('a viewer can look but not change or export', async () => {
    assert.strictEqual((await call('a1.localhost', '/admin', { as: 'a-viewer' })).status, 200)
    for (const p of ['/admin/products', '/admin/offers/1/withdraw', '/admin/offers/1/price', '/admin/jobs/export']) assert.strictEqual((await call('a1.localhost', p, { as: 'a-viewer', form: { price: '1' } })).status, 403)
    assert.strictEqual((await call('a1.localhost', '/admin/export.csv', { as: 'a-viewer' })).status, 403)
    assert.strictEqual((await call('a1.localhost', '/admin')).status, 401)
    assert.strictEqual((await call('a1.localhost', '/admin', { as: 'made-up-token' })).status, 401)
  })
  test('someone in both businesses gets the right role in each', async () => {
    assert.strictEqual((await call('a1.localhost', '/admin/export.csv', { as: 'both' })).status, 403)
    assert.strictEqual((await call('b1.localhost', '/admin/export.csv', { as: 'both' })).status, 200)
  })
  test('removing access works at once, also for a job already waiting, and only in that business', async () => {
    const id = JSON.parse((await call('b1.localhost', '/admin/jobs/export', { as: 'both', form: { x: '1' } })).text).id
    await control.$executeRaw`UPDATE member SET revoked_at = now() WHERE username = 'both' AND business_id = 'b'`
    assert.strictEqual((await call('b1.localhost', '/admin', { as: 'both' })).status, 403)
    assert.strictEqual((await call('a1.localhost', '/admin', { as: 'both' })).status, 200)
    await app.runJobs()
    assert.strictEqual(JSON.parse((await call('b1.localhost', `/admin/jobs/${id}`, { as: 'b-owner' })).text).status, 'REFUSED')
  })
  test('a form posted from another shop\'s page is refused', async () => {
    assert.strictEqual((await call('a1.localhost', '/admin/offers/1/withdraw', { as: 'a-owner', form: { x: '1' }, headers: { origin: 'http://b1.localhost' } })).status, 403)
  })
})

test('adding a product with a photo puts it on that site only', async () => {
  const fd = new FormData()
  for (const [k, v] of Object.entries({ name: 'Emerald dress', item: 'SKU-010', price: '42', qty: '2' })) fd.append(k, v)
  fd.append('photo', new Blob([new Uint8Array(await picture('dress', '#1f7a5a', '#e6f4ee'))]), 'photo.png')
  assert.strictEqual((await call('a1.localhost', '/admin/products', { as: 'a-staff', form: fd })).status, 303)
  assert.match((await call('a1.localhost', '/')).text, /Emerald dress/)
  for (const h of ['a2.localhost', 'b1.localhost']) assert.doesNotMatch((await call(h, '/')).text, /Emerald/)
  assert.strictEqual(await b.product.count({ where: { itemNumber: 'SKU-010' } }), 0)
})

test('the checks can catch a leak: filing every shop under one cache entry shows A on B', async () => {
  const broken = createApp(state, { cacheKey: () => 'catalogue' })
  await listen(broken)
  try {
    await call('a1.localhost', '/', { on: broken })
    assert.match((await call('b1.localhost', '/', { on: broken })).text, A_ONLY)
  } finally { await broken.close() }
})
