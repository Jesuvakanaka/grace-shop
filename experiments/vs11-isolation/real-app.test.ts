// ZP-975: the real Grace Shop production build serving two businesses from one program. Needs a build first:
//   npm run build
//   node --import tsx --test experiments/vs11-isolation/real-app.test.ts
import assert from 'node:assert'
import { rm } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { openDb, teardown } from './fixture'
import { REAL, setupReal } from './real-fixture'
import { startRealApp } from './real-server'

const [A, B] = REAL
const A_ONLY = /wrap dress|Sling pouch|Nova X|USB-C|Msasa|draft A|Customer of A|Dresses|Pouches/i
const B_ONLY = /Linen shirt|Travel pouch|Work shirt|Jacaranda|draft B|Customer of B|Range B/i
let state: Awaited<ReturnType<typeof setupReal>>, app: Awaited<ReturnType<typeof startRealApp>>
const db: Record<string, PrismaClient> = {}, cookie: Record<string, string> = {}

type Reply = { status: number; text: string; headers: http.IncomingHttpHeaders }
function call(host: string, url: string, o: { method?: string; json?: unknown; cookie?: string } = {}): Promise<Reply> {
  const body = o.json === undefined ? null : JSON.stringify(o.json)
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: (app.server.address() as AddressInfo).port, path: url, method: o.method ?? (body ? 'POST' : 'GET'),
      headers: { host, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile', ...(o.cookie ? { cookie: o.cookie } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } : {}) } }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString(), headers: res.headers }))
    })
    req.on('error', reject).end(body ?? undefined)
  })
}
const only = (text: string, mine: RegExp, other: RegExp, where: string) => {
  assert.ok(mine.test(text), `${where}: its own records are missing`)
  assert.ok(!other.test(text), `${where}: shows the other business (${other.exec(text)?.[0]})`)
}

before(async () => {
  await rm(path.join(__dirname, '..', '..', '.next', 'cache', 'fetch-cache'), { recursive: true, force: true })
  state = await setupReal()
  app = await startRealApp(state)
  for (const b of REAL) {
    db[b.id] = openDb(state.businessUrls[b.id])
    const r = await call(b.adminHost, '/api/auth/login', { json: { username: 'owner', password: b.password } })
    assert.strictEqual(r.status, 200, r.text)
    cookie[b.id] = r.headers['set-cookie']![0].split(';')[0]
  }
})
after(async () => {
  await Promise.all(Object.values(db).map((d) => d.$disconnect()))
  await app?.close()
  await teardown()
})

test('sign-in: a password works only at its own business', async () => {
  assert.strictEqual((await call(B.adminHost, '/api/auth/login', { json: { username: 'owner', password: A.password } })).status, 401)
})
test('sign-in: a session from A is refused at B', async () => {
  for (const url of ['/api/auth/session', '/api/products', '/api/website/settings', '/api/marketing/contacts/export']) {
    const r = await call(B.adminHost, url, { cookie: cookie.a })
    assert.ok(!B_ONLY.test(r.text) && (r.status === 401 || r.status === 403 || /"user":null/.test(r.text)), `${url}: ${r.status} ${r.text.slice(0, 80)}`)
  }
})
test('back office lists show their own products', async () => {
  only((await call(A.adminHost, '/api/products', { cookie: cookie.a })).text, /Wrap dress/, /Linen shirt/, 'A')
  only((await call(B.adminHost, '/api/products', { cookie: cookie.b })).text, /Linen shirt/, /Wrap dress/, 'B')
})
test('contacts export holds only its own customers', async () => {
  only((await call(A.adminHost, '/api/marketing/contacts/export', { cookie: cookie.a })).text, A_ONLY, B_ONLY, 'A')
  only((await call(B.adminHost, '/api/marketing/contacts/export', { cookie: cookie.b })).text, B_ONLY, A_ONLY, 'B')
})
test('shop product list, straight after the other shop was opened', async () => {
  only((await call(A.shopHost, '/api/public/products')).text, A_ONLY, B_ONLY, 'A')
  only((await call(B.shopHost, '/api/public/products')).text, B_ONLY, A_ONLY, 'B')
})
for (const page of ['/', '/shop', '/collections', '/new', '/about', '/visit']) test(`shop page ${page}`, async () => {
  const [a, b] = [await call(A.shopHost, page), await call(B.shopHost, page)]
  assert.ok(a.status < 400 && b.status < 400, `${a.status} ${b.status}`)
  assert.ok(!B_ONLY.test(a.text), `A shows B (${B_ONLY.exec(a.text)?.[0]})`); assert.ok(!A_ONLY.test(b.text), `B shows A (${A_ONLY.exec(b.text)?.[0]})`)
  if (page === '/' || page === '/shop') { assert.match(a.text, A_ONLY); assert.match(b.text, B_ONLY) }
})
test('product page: own product, own WhatsApp number', async () => {
  for (const [b, mine, other] of [[A, A_ONLY, B_ONLY], [B, B_ONLY, A_ONLY]] as const) {
    const r = await call(b.shopHost, '/p/piece-1')
    only(r.text, mine, other, b.id)
    const numbers = new Set([...r.text.matchAll(/wa\.me\/(\d+)/g)].map((m) => `+${m[1]}`))
    assert.deepStrictEqual([...numbers], [b.whatsapp], `${b.id} sends enquiries to ${[...numbers]}`)
  }
})
test('product page: the link in the enquiry is the shop\'s own address', async () => {
  for (const [b, other] of [[A, B], [B, A]]) {
    const text = decodeURIComponent((await call(b.shopHost, '/p/piece-1')).text.replace(/%(?![0-9A-F]{2})/gi, '%25'))
    assert.ok(text.includes(`https://${b.shopHost}/p/piece-1`), `${b.id}: its own address is missing`)
    assert.ok(!text.includes(`https://${other.shopHost}/`), `${b.id}: links to the other shop`)
  }
})
test('preview link from A does not open an unpublished product at B', async () => {
  const made = await call(A.adminHost, '/api/website/products/5/preview-token', { cookie: cookie.a, json: {} })
  const token = /"token":"([^"]+)"/.exec(made.text)?.[1] ?? new URL(JSON.parse(made.text).url, 'http://x').searchParams.get('preview')
  assert.ok(token, made.text)
  assert.match((await call(A.shopHost, `/p/draft-a?preview=${token}`)).text, /Secret draft A/)
  assert.doesNotMatch((await call(B.shopHost, `/p/draft-b?preview=${token}`)).text, /Secret draft B/)
})
test('photos: signed in at B, a photo only A has is not found', async () => {
  const hash = (await db.a.productImage.findFirstOrThrow({ where: { productId: 1 } })).imageKey.split('/').pop()
  assert.strictEqual((await call(A.adminHost, `/api/images/${hash}`, { cookie: cookie.a })).status, 200)
  assert.strictEqual((await call(B.adminHost, `/api/images/${hash}`, { cookie: cookie.b })).status, 404)
  for (const url of [`/api/images/public/${hash}`, `/api/images/public/${hash}?w=320`]) {
    assert.strictEqual((await call(A.shopHost, url)).status, 200)
    assert.strictEqual((await call(B.shopHost, url)).status, 404)
  }
  await call(A.adminHost, `/_next/image?url=${encodeURIComponent(`/api/images/${hash}`)}&w=640&q=75`, { cookie: cookie.a })
  assert.notStrictEqual((await call(B.adminHost, `/_next/image?url=${encodeURIComponent(`/api/images/${hash}`)}&w=640&q=75`)).status, 200)
})
test('visitor reports: today\'s numbers are the shop\'s own', async () => {
  const day = new Date(), id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const columns = await db.a.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'AnalyticsEvent' AND is_nullable = 'NO' AND column_default IS NULL`
  const values: Record<string, unknown> = { id: id(1), eventId: id(1), visitId: id(2), deviceId: id(3), type: 'visit_start', day, occurredAt: day, receivedAt: day, at: day, page: 'home', deviceClass: 'mobile', source: 'direct', visitSeq: 1, hour: 10, props: {} }
  const data = Object.fromEntries(columns.map((c) => { assert.ok(c.column_name in values, `fixture needs ${c.column_name}`); return [c.column_name, values[c.column_name]] }))
  await db.a.analyticsEvent.create({ data: data as never })
  const visits = async (b: typeof A) => JSON.parse((await call(b.adminHost, '/api/insights?range=today', { cookie: cookie[b.id] })).text)
  const [ra, rb] = [await visits(A), await visits(B)]
  assert.notDeepStrictEqual(ra.overview ?? ra, rb.overview ?? rb)
})
test('hearts are counted at the shop that was open', async () => {
  const r = await call(B.shopHost, '/api/public/loves', { json: { slug: 'piece-1', on: true, device: '11111111-1111-4111-8111-111111111111' } })
  assert.ok(r.status < 300, `${r.status} ${r.text}`)
  assert.strictEqual((await db.b.product.findUniqueOrThrow({ where: { id: 1 } })).loveCount, 1)
  assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id: 1 } })).loveCount, 0)
})
test('saving website settings at B changes B only, at once', async () => {
  const before = await db.a.siteSettings.findUnique({ where: { id: 1 } })
  const r = await call(B.adminHost, '/api/website/settings', { method: 'PUT', cookie: cookie.b, json: { address: 'Jacaranda new address' } })
  assert.strictEqual(r.status, 200, r.text)
  assert.match((await call(B.shopHost, '/visit')).text, /Jacaranda new address/)
  assert.doesNotMatch((await call(A.shopHost, '/visit')).text, /Jacaranda new address/)
  assert.deepStrictEqual(await db.a.siteSettings.findUnique({ where: { id: 1 } }), before)
})
test('deleting product 4 at B deletes B\'s product 4, not A\'s', async () => {
  const r = await call(B.adminHost, '/api/products/4', { method: 'DELETE', cookie: cookie.b })
  assert.ok(await db.a.product.findUnique({ where: { id: 4 } }), `A's product 4 is gone (B got ${r.status})`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(await db.b.product.findUnique({ where: { id: 4 } }), null)
})
test('150 mixed requests at the same time never cross', async () => {
  await Promise.all(Array.from({ length: 150 }, async (_, i) => {
    const [b, mine, other] = i % 2 ? [A, /Wrap dress/, /Linen shirt/] as const : [B, /Linen shirt/, /Wrap dress/] as const
    only((await call(b.adminHost, '/api/products', { cookie: cookie[b.id] })).text, mine, other, b.id)
    const page = await call(b.shopHost, '/shop')
    only(page.text, b === A ? A_ONLY : B_ONLY, b === A ? B_ONLY : A_ONLY, b.id)
  }))
})
test('an address nobody registered shows no shop', async () => {
  const r = await call('unknown.localhost', '/')
  assert.strictEqual(r.status, 404); assert.doesNotMatch(r.text, A_ONLY); assert.doesNotMatch(r.text, B_ONLY)
})
// ---- names, logos and one business with two websites
const [A1, A2] = A.sites
const shops = [{ ...A1, home: A1.host }, { ...A2, home: A2.host }, { key: 'b', name: B.name, tagline: 'Shirts and more', whatsapp: B.whatsapp, home: B.shopHost }]
const names = shops.map((s) => s.name)
const PAGES = ['/', '/shop', '/new', '/collections', '/about', '/visit', '/privacy', '/p/piece-2', '/no-such-page', '/manifest.webmanifest']
test('every shop page carries the shop\'s own name and never VYRA or another shop\'s', async () => {
  for (const s of shops) for (const page of PAGES) {
    const r = await call(s.home, page)
    assert.ok(r.text.includes(s.name), `${s.name} ${page}: its name is missing`)
    assert.doesNotMatch(r.text, /VYRA|Wear Different/, `${s.name} ${page}`)
    for (const other of names) if (other !== s.name) assert.ok(!r.text.includes(other), `${s.name} ${page}: shows ${other}`)
  }
})
test('the back office carries the business\'s name, before and after sign-in', async () => {
  for (const [b, other] of [[A, B], [B, A]]) for (const page of ['/', '/products']) {
    const r = await call(b.adminHost, page, { cookie: cookie[b.id] })
    assert.match(r.text, new RegExp(`<title>${b.name} - Stock`)); assert.ok(!r.text.includes(other.name)); assert.doesNotMatch(r.text, /VYRA/)
  }
})
test('logos and icons: each shop its own, and no other shop\'s logo', async () => {
  const icons = new Map<string, string>()
  for (const host of [...shops.map((s) => s.home), A.adminHost]) {
    for (const file of ['/icon.svg', '/apple-icon.png', '/favicon.ico', '/api/public/brand-icon?size=512']) { const r = await call(host, file); assert.strictEqual(r.status, 200, `${host}${file}`); assert.match(String(r.headers['content-type']), /image/) }
    icons.set((await call(host, '/icon.svg')).text, host)
  }
  assert.strictEqual(icons.size, 4)
  for (const s of shops) for (const [key, logo] of Object.entries(state.logos)) {
    assert.strictEqual((await call(s.home, `/api/images/public/${logo.split('/').pop()}`)).status, key === s.key ? 200 : 404, `${key}'s logo at ${s.name}`)
  }
})
test('two websites, one business: own choice of products, titles, prices and photos', async () => {
  const list = async (host: string) => (JSON.parse((await call(host, '/api/public/products')).text).items as { slug: string; name: string; priceUsd: number; images: { url: string }[] }[]).sort((x, y) => x.slug.localeCompare(y.slug))
  const [one, two] = [await list(A1.host), await list(A2.host)]
  assert.deepStrictEqual(one.map((p) => [p.slug, p.name, p.priceUsd]), [['piece-1', 'Plum wrap dress', 38], ['piece-2', 'Sling pouch, rose', 14]])
  assert.deepStrictEqual(two.map((p) => [p.slug, p.name, p.priceUsd]), [['piece-2', 'Phone carry pouch', 9.5], ['piece-3', 'Nova X, 8 GB / 256 GB, new', 219], ['piece-4', '30 W USB-C charger', 12]])
  assert.strictEqual((await call(A1.host, one[1].images[0].url)).status, 200); assert.strictEqual((await call(A2.host, one[1].images[0].url)).status, 404)
  assert.strictEqual((await call(A2.host, two[0].images[0].url)).status, 200); assert.strictEqual((await call(A1.host, two[0].images[0].url)).status, 404)
})
test('two websites: a product or collection only one has is not found on the other', async () => {
  for (const [host, url, status] of [[A1.host, '/p/piece-1', 200], [A2.host, '/p/piece-1', 404], [A2.host, '/p/piece-3', 200], [A1.host, '/p/piece-3', 404], [A1.host, '/collections/dresses', 200], [A2.host, '/collections/dresses', 404], [A2.host, '/collections/phones', 200], [A1.host, '/collections/phones', 404]] as const) {
    assert.strictEqual((await call(host, url)).status, status, `${host}${url}`)
  }
  assert.strictEqual((await call(A2.host, '/api/public/loves', { json: { slug: 'piece-1', on: true, device: '22222222-2222-4222-8222-222222222222' } })).status, 404)
})
test('two websites: enquiries go to that website\'s number, greet its name and link to it', async () => {
  for (const s of shops) {
    const links = [...(await call(s.home, '/p/piece-2')).text.matchAll(/https:\/\/wa\.me\/(\d+)\?text=([^"\\<]*)/g)]
    assert.ok(links.length)
    for (const [, number, text] of links) { assert.strictEqual(`+${number}`, s.whatsapp); assert.match(decodeURIComponent(text), new RegExp(`^Hi ${s.name},`)) }
    assert.ok(links.some(([, , text]) => decodeURIComponent(text).includes(`https://${s.home}/p/piece-2`)), `${s.name}: no link to itself`)
  }
})
test('two websites: one stock count, and taking a product off one leaves the other', async () => {
  const office = JSON.parse((await call(A.adminHost, '/api/products', { cookie: cookie.a })).text)
  assert.strictEqual(((office.products ?? office) as { itemNumber: string }[]).filter((p) => p.itemNumber === 'SKU-002').length, 1)
  await db.a.product.update({ where: { id: 2 }, data: { currentQuantity: 0 } })
  await db.a.$executeRaw`UPDATE vs11_offer SET live = false WHERE site_key = 'a2' AND product_id = 4`
  // A save in the back office refreshes both websites at once.
  const saved = await call(A.adminHost, '/api/website/settings', { method: 'PUT', cookie: cookie.a, json: { fewLeftThreshold: 2 } })
  assert.strictEqual(saved.status, 200, saved.text)
  for (const s of A.sites) {
    const items = JSON.parse((await call(s.host, '/api/public/products')).text).items as { slug: string; availability: string }[]
    assert.strictEqual(items.find((p) => p.slug === 'piece-2')?.availability, 'SOLD_OUT', s.name)
    assert.ok(!items.some((p) => p.slug === 'piece-4'), s.name)
  }
  assert.strictEqual((await call(A2.host, '/p/piece-4')).status, 404)
  assert.ok((await db.a.product.findUniqueOrThrow({ where: { id: 4 } })).published)
})
test('150 mixed requests to the three websites at the same time never cross', async () => {
  await Promise.all(Array.from({ length: 150 }, async (_, i) => {
    const s = shops[i % 3], text = (await call(s.home, '/')).text
    assert.ok(text.includes(s.name)); for (const other of names) if (other !== s.name) assert.ok(!text.includes(other), `${s.name} shows ${other}`)
  }))
})
test('saved shop pages still belong to the right shop after they refresh themselves (62 s)', async () => {
  await db.b.product.update({ where: { id: 3 }, data: { publicName: 'Jacaranda refreshed shirt' } })
  await new Promise((r) => setTimeout(r, 62_000))
  for (let i = 0; i < 3; i++) { await call(B.shopHost, '/api/public/products'); await call(A.shopHost, '/api/public/products'); await new Promise((r) => setTimeout(r, 500)) }
  const [a, b] = [(await call(A.shopHost, '/api/public/products')).text, (await call(B.shopHost, '/api/public/products')).text]
  only(a, A_ONLY, B_ONLY, 'A'); only(b, B_ONLY, A_ONLY, 'B')
  assert.match(b, /Jacaranda refreshed shirt/)
})
