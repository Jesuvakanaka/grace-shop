// ZP-975: the real Grace Shop production build serving two businesses from one program. Needs a build first:
//   npm run build
//   node --import tsx --test experiments/vs11-isolation/real-app.test.ts
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import { openDb, teardown } from './fixture'
import { REAL, setupReal } from './real-fixture'
import { startRealApp } from './real-server'
import { settle } from '../../src/lib/plans/bills'
import { heldRevision, recordOffer } from '../../src/lib/websites/approval'
import { reconcile } from '../../src/lib/plans/reconcile'
import { choosePlan, hold, noteNotice, pay, planDay, release, startTrial } from '../../src/lib/plans/service'
import { codeAt, stepAt } from '../../src/lib/one-time-code'
import { newLink } from '../../src/lib/team/service'
import { addShopDays, shopDayDate } from '../../src/lib/shop-day'

const [A, B] = REAL
const A_ONLY = /wrap dress|Sling pouch|Nova X|USB-C|Msasa|draft A|Customer of A|Dresses|Pouches/i
const B_ONLY = /Linen shirt|Travel pouch|Work shirt|Jacaranda|draft B|Customer of B|Range B/i
let state: Awaited<ReturnType<typeof setupReal>>, app: Awaited<ReturnType<typeof startRealApp>>
const db: Record<string, PrismaClient> = {}, cookie: Record<string, string> = {}

type Reply = { status: number; text: string; bytes: Buffer; headers: http.IncomingHttpHeaders }
function call(host: string, url: string, o: { method?: string; json?: unknown; raw?: string; cookie?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  const body = o.raw ?? (o.json === undefined ? null : JSON.stringify(o.json))
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: (app.server.address() as AddressInfo).port, path: url, method: o.method ?? (body ? 'POST' : 'GET'),
      headers: { host, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile', ...(o.cookie ? { cookie: o.cookie } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } : {}), ...o.headers } }, (res) => {
      const parts: Buffer[] = []
      res.on('data', (d) => parts.push(d)).on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(parts).toString(), bytes: Buffer.concat(parts), headers: res.headers }))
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
  const at = new Date(), day = shopDayDate(planDay()), id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const columns = await db.a.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'AnalyticsEvent' AND is_nullable = 'NO' AND column_default IS NULL`
  const values: Record<string, unknown> = { id: id(1), eventId: id(1), visitId: id(2), deviceId: id(3), type: 'visit_start', day, occurredAt: at, receivedAt: at, at, page: 'home', deviceClass: 'mobile', source: 'direct', visitSeq: 1, hour: 10, props: {} }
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
  await db.a.$executeRaw`UPDATE "WebsiteOffer" SET live = false WHERE "websiteId" = 'a2' AND "productId" = 4`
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
// ---- the owner's website screens
const SITES = '/api/website/sites'
const asOwner = (b: typeof A, url: string, method = 'GET', json?: unknown) => call(b.adminHost, url, { method, json, cookie: cookie[b.id] })
const offer = (o: object = {}) => ({ title: 'Sling pouch, rose', priceUsd: 14, imageKeys: [state.logos.a1], live: true, ...o })
const shopItems = async (host: string) => JSON.parse((await call(host, '/api/public/products')).text).items as { slug: string; name: string; priceUsd: number | null; images: { url: string }[] }[]
const upload = async (b: typeof A, colour: string) => {
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: colour } }).png().toBuffer()
  const edge = 'made-up-boundary'
  const body = Buffer.concat([Buffer.from(`--${edge}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${edge}--\r\n`)])
  const text = await new Promise<string>((resolve, reject) => http.request({ host: '127.0.0.1', port: (app.server.address() as AddressInfo).port, path: '/api/upload', method: 'POST',
    headers: { host: b.adminHost, cookie: cookie[b.id], origin: `http://${b.adminHost}`, 'sec-fetch-site': 'same-origin', 'content-type': `multipart/form-data; boundary=${edge}`, 'content-length': body.length } }, (res) => {
    let t = ''; res.on('data', (d) => { t += d }).on('end', () => resolve(t)) }).on('error', reject).end(body))
  return `products/${(JSON.parse(text).url as string).split('/').pop()}`
}
test('websites screen: each owner sees only their own websites, and staff none', async () => {
  const ids = async (b: typeof A) => (JSON.parse((await asOwner(b, SITES)).text).sites as { id: string; name: string }[]).map((s) => s.name)
  assert.deepStrictEqual(await ids(A), ['Msasa Style', 'Msasa Tech']); assert.deepStrictEqual(await ids(B), ['Jacaranda Menswear'])
  const login = await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })
  const staff = login.headers['set-cookie']![0].split(';')[0]
  for (const [url, method, json] of [[SITES, 'GET'], [`${SITES}/a1`, 'GET'], [`${SITES}/a1`, 'PATCH', { name: 'Taken' }], [`${SITES}/a1/products/2`, 'PUT', offer()]] as const) {
    assert.strictEqual((await call(A.adminHost, url, { method, json, cookie: staff })).status, 403, `staff ${method} ${url}`)
    assert.strictEqual((await call(A.adminHost, url, { method, json })).status, 401, `signed out ${method} ${url}`)
    if (url !== SITES) assert.strictEqual((await asOwner(B, url, method, json)).status, 404, `B ${method} ${url}`)
  }
  const list = (await asOwner(A, `${SITES}/a1`)).text
  assert.doesNotMatch(list, /cost|wholesale/i); assert.doesNotMatch(list, B_ONLY)
})
test('websites screen: the pages open for the owner', async () => {
  assert.match((await asOwner(A, '/website')).text, /NEXT_REDIRECT;replace;\/website\/sites;/) // sent while the page streams
  for (const page of ['/website/sites', '/website/sites/a1', '/website/categories']) { const r = await asOwner(A, page); assert.strictEqual(r.status, 200, page); assert.doesNotMatch(r.text, /VYRA/, page) }
})
test('websites screen: a new name, logo and number show at once on that website only', async () => {
  const logoKey = await upload(A, '#123456')
  const r = await asOwner(A, `${SITES}/a2`, 'PATCH', { name: 'Msasa Gadgets', tagline: 'Phones you can trust', logoKey, whatsappNumber: '+263 77 000 0022' })
  assert.strictEqual(r.status, 200, r.text)
  const [one, two] = [(await call(A1.host, '/p/piece-2')).text, (await call(A2.host, '/p/piece-2')).text]
  assert.match(two, /Msasa Gadgets/); assert.doesNotMatch(two, /Msasa Tech/); assert.match(two, /wa\.me\/263770000022/); assert.doesNotMatch(two, /wa\.me\/263770000002\b/)
  assert.match(one, /Msasa Style/); assert.doesNotMatch(one, /Gadgets/); assert.match(one, /wa\.me\/263770000001/)
  const file = `/api/images/public/${logoKey.split('/').pop()}`
  assert.deepStrictEqual([(await call(A2.host, file)).status, (await call(A1.host, file)).status, (await call(B.shopHost, file)).status], [200, 404, 404])
  assert.match((await call(B.shopHost, '/')).text, /Jacaranda Menswear/)
})
test('websites screen: price, name and photo for one website; the other website, the product and the stock stay', async () => {
  const product = () => db.a.product.findUniqueOrThrow({ where: { id: 2 }, include: { images: true } })
  const [before, otherBefore] = [await product(), (await shopItems(A2.host)).find((p) => p.slug === 'piece-2')]
  const [first, second] = [await upload(A, '#aa3311'), await upload(A, '#11aa33')]
  const r = await asOwner(A, `${SITES}/a1/products/2`, 'PUT', offer({ title: 'Evening pouch', priceUsd: 16.75, imageKeys: [second, first] }))
  assert.strictEqual(r.status, 200, r.text)
  const mine = (await shopItems(A1.host)).find((p) => p.slug === 'piece-2')!
  assert.deepStrictEqual([mine.name, mine.priceUsd], ['Evening pouch', 16.75])
  assert.match(mine.images[0].url, new RegExp(second.split('/').pop()!.slice(0, 32)))
  assert.deepStrictEqual((await shopItems(A2.host)).find((p) => p.slug === 'piece-2'), otherBefore)
  assert.deepStrictEqual(await product(), before)
  // Hide the price, then take it off; the other website keeps it.
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/2`, 'PUT', offer({ priceUsd: null }))).status, 200)
  assert.strictEqual((await shopItems(A1.host)).find((p) => p.slug === 'piece-2')!.priceUsd, null)
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/2`, 'PUT', offer({ live: false }))).status, 200)
  assert.deepStrictEqual([(await call(A1.host, '/p/piece-2')).status, (await call(A2.host, '/p/piece-2')).status], [404, 200])
  assert.deepStrictEqual(await product(), before)
})
test('websites screen: a product new to a website appears there', async () => {
  assert.strictEqual((await call(A1.host, '/p/piece-3')).status, 404)
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/3`, 'PUT', offer({ title: 'Nova X gift set', priceUsd: 230 }))).status, 200)
  assert.match((await call(A1.host, '/p/piece-3')).text, /Nova X gift set/); assert.doesNotMatch((await call(A2.host, '/p/piece-3')).text, /gift set/)
})
test('websites screen: wrong details are refused and nothing changes', async () => {
  const all = () => db.a.$queryRaw`SELECT * FROM "WebsiteOffer" ORDER BY 1, 2`, sites = () => db.a.$queryRaw`SELECT * FROM "Website" ORDER BY 1`
  const before = [await all(), await sites()]
  const onlyB = await upload(B, '#777788') // a photo that is only in B's storage
  for (const [url, method, json, status] of [
    [`${SITES}/a1`, 'PATCH', { name: '' }, 400], [`${SITES}/a1`, 'PATCH', { name: 'VYRA' }, 400], [`${SITES}/a1`, 'PATCH', { whatsappNumber: '12' }, 400], [`${SITES}/a1`, 'PATCH', { logoKey: onlyB }, 400], [`${SITES}/a1`, 'PATCH', { id: 'b1' }, 400],
    [`${SITES}/b1`, 'PATCH', { name: 'Mine now' }, 404], [`${SITES}/a1/products/1`, 'PUT', offer({ priceUsd: 0 }), 400], [`${SITES}/a1/products/1`, 'PUT', offer({ imageKeys: [onlyB] }), 400],
    [`${SITES}/a1/products/5`, 'PUT', offer(), 409], [`${SITES}/a1`, 'PATCH', { sells: 'cars' }, 400], [`${SITES}/a1/products/999`, 'PUT', offer(), 404], [`${SITES}/a1?page=0`, 'GET', undefined, 400],
  ] as const) { const r = await asOwner(A, url, method, json); assert.strictEqual(r.status, status, `${method} ${url} ${JSON.stringify(json)}: ${r.text}`) }
  assert.deepStrictEqual([await all(), await sites()], before)
})
// ---- add a product from a phone and put it on the websites
const ADD = '/api/website/add-product'
const fresh = (imageKeys: string[], o: object = {}) => ({ name: 'Blue wrap dress', imageKeys, priceUsd: 32.5, hidePrice: false, quantity: 4, categoryId: 1, websiteIds: ['a1'], ...o })
const added = (r: Reply) => (JSON.parse(r.text) as { product: { id: number; itemNumber: string; shownOn: { name: string; url: string }[] } }).product
test('add a product: it is on the chosen website at once, with its stock, price and photos, and nowhere else', async () => {
  const photos = [await upload(A, '#102030'), await upload(A, '#302010')]
  const r = await asOwner(A, ADD, 'POST', fresh(photos, { description: 'Soft cotton.', sizes: 'S, M', costUsd: 12 }))
  assert.strictEqual(r.status, 201, r.text)
  const { id, itemNumber, shownOn } = added(r)
  assert.strictEqual(itemNumber, 'P-0001'); assert.deepStrictEqual(shownOn, [{ id: 'a1', name: 'Msasa Style', url: `https://${A1.host}/p/blue-wrap-dress`, wholeCatalogue: false, open: true }])
  const page = await call(A1.host, '/p/blue-wrap-dress')
  assert.strictEqual(page.status, 200); assert.match(page.text, /Soft cotton\./); assert.match(page.text, /32\.5/)
  assert.deepStrictEqual([(await call(A2.host, '/p/blue-wrap-dress')).status, (await call(B.shopHost, '/p/blue-wrap-dress')).status], [404, 404])
  assert.strictEqual((await call(A1.host, `/api/images/public/${photos[1].split('/').pop()}`)).status, 200)
  const p = await db.a.product.findUniqueOrThrow({ where: { id }, include: { stockMovements: true, images: true } })
  assert.deepStrictEqual([p.currentQuantity, p.unitCostUsd, p.sellingPriceUsd, p.createdBy, p.images.length, p.stockMovements.map((m) => [m.movementType, m.quantity])], [4, 12, 32.5, 'owner', 2, [['OPENING_BALANCE', 4]]])
  assert.strictEqual(await db.b.product.count({ where: { productName: 'Blue wrap dress' } }), 0)
  assert.doesNotMatch(page.text, /unitCost/)
})
test('add a product: sent twice on a bad connection, even at the same moment, it is saved once', async () => {
  const one = fresh([await upload(A, '#445566')], { name: 'Red scarf', websiteIds: ['a1', 'a2'] })
  const replies = await Promise.all([1, 2, 3].map(() => asOwner(A, ADD, 'POST', one)))
  assert.deepStrictEqual(replies.map((r) => r.status), [201, 201, 201])
  assert.strictEqual(new Set(replies.map((r) => added(r).id)).size, 1); assert.strictEqual(await db.a.product.count({ where: { productName: 'Red scarf' } }), 1)
  assert.deepStrictEqual(added(replies[0]).shownOn.map((w) => w.name), (await db.a.website.findMany({ orderBy: { id: 'asc' } })).map((w) => w.name))
  const other = await asOwner(A, ADD, 'POST', { ...one, priceUsd: 99 })
  assert.strictEqual(other.status, 409); assert.match(other.text, /a few minutes ago/)
  // Different products at the same moment each get their own number.
  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => asOwner(A, ADD, 'POST', { ...one, name: `Scarf ${i}` })))
  assert.strictEqual(new Set(many.map((r) => added(r).itemNumber)).size, 8)
})
test('add a product: kept off every website, with a new category, then switched on from the website', async () => {
  const r = await asOwner(A, ADD, 'POST', fresh([await upload(A, '#998877')], { name: 'Straw hat', categoryId: null, newCategory: 'Hats', websiteIds: [], hidePrice: true, priceUsd: null }))
  assert.strictEqual(r.status, 201, r.text)
  const { id, shownOn } = added(r); assert.deepStrictEqual(shownOn, [])
  assert.strictEqual((await call(A1.host, '/p/straw-hat')).status, 404)
  const key = (await db.a.productImage.findFirstOrThrow({ where: { productId: id } })).imageKey
  const on = await asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', offer({ title: 'Straw hat', priceUsd: null, imageKeys: [key] }))
  assert.strictEqual(on.status, 200, on.text); assert.strictEqual((await call(A1.host, '/p/straw-hat')).status, 200); assert.strictEqual((await call(A1.host, '/collections/hats')).status, 200)
  // Hidden from every website in Products: one website cannot quietly bring it back everywhere.
  assert.strictEqual((await asOwner(A, `/api/website/products/${id}/publish`, 'POST', { publish: false })).status, 200)
  const back = await asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', offer({ title: 'Straw hat', imageKeys: [key] }))
  assert.strictEqual(back.status, 409); assert.match(back.text, /You hid this product/)
})
test('add a product: refused with a reason, and nothing half-saved', async () => {
  const mine = await upload(A, '#0f0f0f'), onlyB = await upload(B, '#0e0e0e')
  const count = async () => [await db.a.product.count(), await db.a.websiteOffer.count(), await db.a.stockMovement.count(), await db.a.category.count()]
  const before = await count()
  for (const [json, status] of [[fresh([onlyB]), 400], [fresh([mine], { websiteIds: ['b1'] }), 400], [fresh([mine], { categoryId: 999 }), 400], [fresh([mine], { itemNumber: 'SKU-001', name: 'Copy' }), 409], [fresh([mine], { quantity: -1 }), 400], [fresh([mine], { published: true }), 400]] as const) {
    const r = await asOwner(A, ADD, 'POST', json); assert.strictEqual(r.status, status, `${JSON.stringify(json)}: ${r.text}`); assert.ok(Object.keys(JSON.parse(r.text).fieldErrors).length)
  }
  assert.deepStrictEqual(await count(), before)
  const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
  for (const [cookies, status] of [[staff, 403], [undefined, 401], [cookie.b, 401]] as const) for (const method of ['GET', 'POST']) assert.strictEqual((await call(A.adminHost, ADD, { method, cookie: cookies, json: method === 'POST' ? fresh([mine]) : undefined })).status, status, `${method} ${status}`)
})
test('add a product: a business with one website shows it straight from its catalogue', async () => {
  const c = await db.b.category.findFirstOrThrow()
  const r = await asOwner(B, ADD, 'POST', fresh([await upload(B, '#335577')], { name: 'Oxford shirt', categoryId: c.id, websiteIds: ['b1'] }))
  assert.strictEqual(r.status, 201, r.text); assert.deepStrictEqual(added(r).shownOn.map((w) => w.url), [`https://${B.shopHost}/p/oxford-shirt`])
  assert.strictEqual((await call(B.shopHost, '/p/oxford-shirt')).status, 200); assert.strictEqual(await db.b.websiteOffer.count(), 0)
})
const EDIT = '/api/website/edit-product'
const opened = async (b: typeof A, id: number) => { const r = await asOwner(b, `${EDIT}/${id}`); assert.strictEqual(r.status, 200, r.text); return JSON.parse(r.text).product as Record<string, never> & { own: object[]; websiteIds: string[]; imageKeys: string[]; quantity: number } }
/** What the form sends for a product as it was opened. */
const formOf = ({ id: _id, own: _own, itemNumber: _n, ...p }: Awaited<ReturnType<typeof opened>>, o: object = {}) => ({ ...p, stockWas: p.quantity, variantsWas: (p as { variants?: unknown }).variants, ...o })
test('change a product: websites follow it, except where they have their own name, price or photos', async () => {
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([await upload(A, '#5a5a11')], { name: 'Canvas bag', priceUsd: 20, websiteIds: ['a1', 'a2'] })))
  const before = await opened(A, id); assert.deepStrictEqual([before.websiteIds, before.own], [['a1', 'a2'], []])
  assert.strictEqual((await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', offer({ title: 'Canvas bag', priceUsd: 26, imageKeys: before.imageKeys }))).status, 200)
  const photo = await upload(A, '#11115a')
  const r = await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id), { name: 'Canvas tote', priceUsd: 22, imageKeys: [photo, ...before.imageKeys], quantity: 7 }))
  assert.strictEqual(r.status, 200, r.text)
  const at = async (host: string) => { const p = (await shopItems(host)).find((x) => x.name === 'Canvas tote')!; return [p.priceUsd, p.images[0].url.includes(photo.split('/').pop()!.slice(0, 32))] }
  assert.deepStrictEqual([await at(A1.host), await at(A2.host)], [[22, true], [26, true]])
  const now = await opened(A, id); assert.deepStrictEqual(now.own, [{ websiteId: 'a2', title: null, price: { usd: 26 }, photos: false, imageKeys: now.imageKeys }])
  assert.deepStrictEqual((await db.a.stockMovement.findMany({ where: { productId: id }, orderBy: { id: 'asc' } })).map((m) => [m.movementType, m.quantity, m.closingBalance]), [['OPENING_BALANCE', 4, 4], ['ADJUSTMENT', 3, 7]])
  // A sale while the form is open: a price change goes through and leaves the stock; a new count is asked again.
  const open = await opened(A, id)
  await db.a.product.update({ where: { id }, data: { currentQuantity: 5 } })
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(open, { priceUsd: 23 }))).status, 200)
  assert.strictEqual((await opened(A, id)).quantity, 5)
  // (Its own save above changed what the first website shows, so the old form takes what the websites have now: ZP-1331.)
  const clash = await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf({ ...open, offersWas: (await opened(A, id)).offersWas } as unknown as typeof open, { quantity: 9, priceUsd: 50 }))
  assert.strictEqual(clash.status, 409); assert.match(clash.text, /changed to 5/); assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).sellingPriceUsd, 23)
  // Off one website, then off both.
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id), { websiteIds: ['a1'] }))).status, 200)
  const slug = (await db.a.product.findUniqueOrThrow({ where: { id } })).slug
  assert.deepStrictEqual([(await call(A1.host, `/p/${slug}`)).status, (await call(A2.host, `/p/${slug}`)).status], [200, 404])
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id), { websiteIds: [] }))).status, 200)
  assert.strictEqual((await call(A1.host, `/p/${slug}`)).status, 404)
})
test('change a product: opening and saving with no change changes nothing but the time and the name of who saved', async () => {
  for (const [b, d] of [[A, db.a], [B, db.b]] as const) for (const { id } of await d.product.findMany({ select: { id: true } })) {
    const all = async () => JSON.stringify(await d.product.findUniqueOrThrow({ where: { id }, include: { images: { orderBy: { id: 'asc' } }, stockMovements: true, websiteOffers: { orderBy: { websiteId: 'asc' } } } }), (k, v) => (['updatedAt', 'updatedBy'].includes(k) ? undefined : v))
    const p = await opened(b, id), before = await all()
    const r = await asOwner(b, `${EDIT}/${id}`, 'PUT', formOf(p)); assert.strictEqual(r.status, 200, `${b.id} ${id}: ${r.text}`)
    assert.strictEqual(await all(), before, `${b.id} ${id}`)
  }
})
test('change a product: only its owner, and a business with one website can hide and show it', async () => {
  const p = await opened(B, 1)
  assert.strictEqual((await asOwner(B, `${EDIT}/999999`)).status, 404)
  assert.strictEqual((await call(B.adminHost, `${EDIT}/1`)).status, 401); assert.strictEqual((await call(B.adminHost, `${EDIT}/1`, { cookie: cookie.a })).status, 401)
  const staff = (await call(B.adminHost, '/api/auth/login', { json: { username: 'helper', password: B.password } })).headers['set-cookie']![0].split(';')[0]
  assert.strictEqual((await call(B.adminHost, `${EDIT}/1`, { method: 'PUT', cookie: staff, json: formOf(p) })).status, 403)
  assert.strictEqual((await asOwner(B, `${EDIT}/1`, 'PUT', formOf(p, { websiteIds: ['a1'] }))).status, 400)
  assert.strictEqual((await asOwner(B, `${EDIT}/1`, 'PUT', formOf(p, { websiteIds: [] }))).status, 200); assert.strictEqual((await call(B.shopHost, '/p/piece-1')).status, 404)
  assert.strictEqual((await asOwner(B, `${EDIT}/1`, 'PUT', formOf(p))).status, 200); assert.strictEqual((await call(B.shopHost, '/p/piece-1')).status, 200)
})
test('delete a product: one never sold goes for good; a sold one keeps its sales and leaves the websites', async () => {
  const key = await upload(A, '#334455'), make = async (name: string) => { const r = await asOwner(A, ADD, 'POST', fresh([key], { name, websiteIds: ['a1', 'a2'] })); assert.strictEqual(r.status, 201, r.text); return added(r).id }
  const [never, sold] = [await make('Mistake dress'), await make('Sold dress')]
  const shown = async (name: string) => Promise.all([A1.host, A2.host].map(async (h) => (await call(h, '/api/public/products')).text.includes(name)))
  assert.deepStrictEqual(await shown('Mistake dress'), [true, true])
  const sale = await asOwner(A, '/api/sales', 'POST', { saleDate: new Date().toISOString(), paymentType: 'CASH', cashAmount: 32.5, creditAmount: 0, items: [{ productId: sold, quantity: 1, unitPrice: 32.5 }] }); assert.ok(sale.status < 300, sale.text)
  const can = async (id: number) => (JSON.parse((await asOwner(A, `${EDIT}/${id}`)).text) as { canDelete: boolean }).canDelete
  assert.deepStrictEqual([await can(never), await can(sold)], [true, false])
  assert.strictEqual((await call(A.adminHost, `${EDIT}/${never}`, { method: 'DELETE' })).status, 401)
  assert.strictEqual((await asOwner(B, `${EDIT}/${never}`, 'DELETE')).status, 404); assert.strictEqual((await asOwner(A, `${EDIT}/${never}?from=x`, 'DELETE')).status, 400)
  assert.strictEqual((await asOwner(A, `${EDIT}/${never}`, 'DELETE')).status, 200); assert.deepStrictEqual(await shown('Mistake dress'), [false, false])
  assert.strictEqual(await db.a.stockMovement.count({ where: { productId: never } }), 0); assert.strictEqual(await db.a.websiteOffer.count({ where: { productId: never } }), 0)
  assert.strictEqual((await asOwner(A, `${EDIT}/${never}`, 'DELETE')).status, 404)
  assert.deepStrictEqual(await shown('Sold dress'), [true, true], 'a photo and a category shared with the deleted one are untouched')
  const no = await asOwner(A, `${EDIT}/${sold}`, 'DELETE'); assert.strictEqual(no.status, 409); assert.match(no.text, /stays in your records/)
  const kept = () => db.a.product.findUniqueOrThrow({ where: { id: sold }, select: { currentQuantity: true, _count: { select: { saleItems: true, stockMovements: true } } } }), before = await kept()
  assert.strictEqual((await asOwner(A, `${EDIT}/${sold}?from=websites`, 'DELETE')).status, 200); assert.deepStrictEqual(await shown('Sold dress'), [false, false]); assert.deepStrictEqual(await kept(), before)
  assert.deepStrictEqual((await opened(A, sold)).websiteIds, [])
})
test('an electronics website speaks of products, a fashion website of looks and pieces', async () => {
  const words = async (host: string) => (await call(host, '/shop')).text + (await call(host, '/new')).text + (await call(host, '/')).text
  const odd = /.{0,40}(\blooks?\b(?! up|-)|\bpieces?\b(?!-)).{0,40}/i.exec(await words(A2.host)); assert.strictEqual(odd?.[0], undefined); assert.match(await words(A1.host), /piece/i)
  assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { sells: 'fashion' })).status, 200); assert.match(await words(A2.host), /piece/i)
  assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { sells: 'other' })).status, 200)
})
test('each website has its own colours, and only the owner of that business sets them', async () => {
  const sheet = async (host: string, path = '/') => /<style data-testid="site-colours">([^<]*)</.exec((await call(host, path)).text)?.[1]
  const theme = async (host: string) => /name="theme-color" content="([^"]*)"/.exec((await call(host, '/privacy')).text)?.[1]?.toLowerCase()
  assert.strictEqual(await sheet(A1.host), undefined); assert.strictEqual(await theme(A2.host), '#5f7a1f')
  const saved = await asOwner(A, `${SITES}/a2`, 'PATCH', { mainColour: '#1D5FD1', background: 'white' })
  assert.strictEqual(saved.status, 200, saved.text); assert.strictEqual(JSON.parse(saved.text).site.mainColour, '#1d5fd1')
  for (const path of ['/', '/search', '/list', '/privacy']) assert.match(await sheet(A2.host, path) ?? '', /--color-brand-olive:#1d5fd1;.*--color-brand-cream:#f5f5f5/, path)
  assert.strictEqual(await theme(A2.host), '#1d5fd1'); assert.match((await call(A2.host, '/manifest.webmanifest')).text, /#1d5fd1/)
  // Not on the same owner's other website, the other business, or the back office.
  for (const host of [A1.host, B.shopHost, A.adminHost]) assert.strictEqual(await sheet(host), undefined, host)
  assert.strictEqual((await asOwner(B, `${SITES}/a2`, 'PATCH', { mainColour: '#000000' })).status, 404)
  for (const bad of [{ mainColour: 'red;}' }, { mainColour: '#fff' }, { background: 'BLACK' }]) assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', bad)).status, 400)
  await assert.rejects(db.a.website.update({ where: { id: 'a2' }, data: { mainColour: '</style>' } }), 'the database refuses it too')
  assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { mainColour: '#5f7a1f', background: 'cream' })).status, 200); assert.strictEqual(await sheet(A2.host), undefined)
})
test('Studio credits: each business has its own, and work at one never touches the other', async () => {
  const balance = async (b: typeof A) => JSON.parse((await asOwner(b, '/api/studio/credits')).text).balance
  const before = await balance(A); assert.strictEqual(before.available, 500); assert.strictEqual((await balance(B)).available, 0); assert.deepStrictEqual((await balance(B)).recent, [])
  const piece = async (b: typeof A) => (await db[b.id].captureDraft.create({ data: { imageMode: 'AI', referenceKeys: [await upload(b, '#445566')], generatedKeys: ['', '', ''] } })).id
  const run = async (b: typeof A, id: number) => JSON.parse((await asOwner(b, `/api/capture/${id}/run`, 'POST', {})).text).draft
  const mine = await piece(A), theirs = await piece(B)
  const refused = await run(B, theirs); assert.strictEqual(refused.status, 'FAILED'); assert.match(refused.error, /needs 80 credits and you have 0/)
  // Four steps, and more taps than steps at the same moment.
  let d; for (let i = 0; i < 8 && d?.status !== 'READY'; i++) [d] = await Promise.all([run(A, mine), run(A, mine)]); d = await run(A, mine)
  assert.strictEqual(d.status, 'READY'); assert.deepStrictEqual([(await balance(A)).available, (await balance(A)).held, (await balance(B)).available], [420, 0, 0])
  // Only the owner sees them, and nobody can add any from the app.
  const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
  assert.strictEqual((await call(A.adminHost, '/api/studio/credits', { cookie: staff })).status, 403)
  for (const [body, status] of [[{ monthlyLimit: -1 }, 400], [{ available: 9 }, 400], [{ monthlyLimit: 100, available: 9999 }, 200], [{ monthlyLimit: null }, 200]] as const) assert.strictEqual((await asOwner(A, '/api/studio/credits', 'PATCH', body)).status, status, JSON.stringify(body))
  assert.strictEqual((await balance(A)).available, 420)
  // The product comes from the finished photos, on no website until the owner chooses one.
  // ZP-1623: the third sample is marked, so the owner must say that they looked.
  assert.deepStrictEqual(['listing', 'photo-0', 'photo-1', 'photo-2'].map((u) => d.checks[u].verdict), ['PASSED', 'PASSED', 'PASSED', 'LOOK'])
  const unseen = await asOwner(A, `/api/capture/${mine}/approve`, 'POST', { publish: false }); assert.strictEqual(unseen.status, 400, unseen.text); assert.strictEqual(JSON.parse(unseen.text).field, 'looked')
  const ok = await asOwner(A, `/api/capture/${mine}/approve`, 'POST', { publish: false, looked: true }); assert.strictEqual(ok.status, 200, ok.text)
  assert.deepStrictEqual([await db.a.studioCheck.count(), await db.b.studioCheck.count()], [8, 0])
  assert.deepStrictEqual(JSON.parse((await asOwner(A, `${EDIT}/${JSON.parse(ok.text).productId}`)).text).product.websiteIds, [])
})
test('electronics: two versions of one phone, found by their details on their own website only', async () => {
  assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { sells: 'other' })).status, 200)
  const key = await upload(A, '#101820')
  const phone = (specs: object, priceUsd: number) => asOwner(A, ADD, 'POST', fresh([key], { name: 'Kite 7', priceUsd, websiteIds: ['a2'], specs: { brand: 'Kite', model: 'Kite 7', condition: 'used', warranty: '3 months', ...specs } }))
  // The same name and photo within minutes: two products, because the details differ. The same one again is still one.
  const [small, big, again] = [await phone({ ramGb: 6, storageGb: 128 }, 140), await phone({ ramGb: 8, storageGb: 256 }, 190), await phone({ ramGb: 8, storageGb: 256 }, 190)]
  for (const r of [small, big, again]) assert.strictEqual(r.status, 201, r.text)
  assert.notStrictEqual(added(small).id, added(big).id); assert.strictEqual(added(again).id, added(big).id)
  const found = async (q: string, host = A2.host) => [...(await call(host, `/search${q}`)).text.matchAll(/data-testid="search-card"[\s\S]*?<\/a>/g)].map((m) => m[0])
  const both = await found('?q=kite'); assert.strictEqual(both.length, 2)
  const [one] = await found('?q=kite&ram=8'); assert.match(one, /Kite 7, 8\u00a0GB \/ 256\u00a0GB/); assert.match(one, /\$190/); assert.match(one, /Used/); assert.match(one, /Warranty: 3 months/)
  assert.strictEqual((await found('?model=kite+7&storage=128&max=150')).length, 1); assert.strictEqual((await found('?q=kite&max=100')).length, 0)
  // The shared link and the WhatsApp message say which one it is.
  const page = await call(A2.host, new URL(added(big).shownOn[0].url).pathname)
  assert.strictEqual(page.status, 200); assert.match(page.text, /Kite%207%2C%208%20GB%20%2F%20256%20GB/)
  assert.doesNotMatch(one, />New</); assert.match(one, />Just in</) // a used phone is never called new
  // No fashion product, nothing of the other business, no private detail; a fashion website has no search page.
  const all = (await call(A2.host, '/search')).text
  assert.doesNotMatch(all, /wrap dress/i); assert.doesNotMatch(all, B_ONLY); assert.doesNotMatch(all, /unitCost|costUsd|itemNumber/)
  for (const host of [A1.host, B.shopHost]) { const r = await call(host, '/search'); assert.match(r.text, /can(&#x27;|')t be found|404/); assert.doesNotMatch(r.text, /Kite/) }
  // Changing it: the details can be corrected and cleared; hidden, it is gone from the search.
  const EDIT = `/api/website/edit-product/${added(big).id}`
  const p = (JSON.parse((await asOwner(A, EDIT)).text) as { product: { specs: object; imageKeys: string[]; categoryId: number } }).product
  assert.deepStrictEqual(p.specs, { brand: 'Kite', model: 'Kite 7', ramGb: 8, storageGb: 256, condition: 'used', warranty: '3 months' })
  const { itemNumber: _, ...body } = fresh([key], { name: 'Kite 7', priceUsd: 190, websiteIds: ['a2'], categoryId: p.categoryId }) as Record<string, unknown>
  const edit = async (o: object) => asOwner(A, EDIT, 'PUT', { ...body, stockWas: body.quantity, offersWas: JSON.parse((await asOwner(A, EDIT)).text).product.offersWas, ...o })
  assert.strictEqual((await edit({ specs: { ...p.specs, ramGb: 12 } })).status, 200)
  assert.strictEqual((await found('?q=kite&ram=12')).length, 1); assert.strictEqual((await found('?q=kite&ram=8')).length, 0)
  assert.strictEqual((await edit({ specs: { ramGb: 5 } })).status, 400)
  assert.strictEqual((await edit({ specs: { ...p.specs, ramGb: 12 }, websiteIds: [] })).status, 200); assert.strictEqual((await found('?q=kite')).length, 1)
  assert.strictEqual((await edit({ specs: {}, websiteIds: ['a2'] })).status, 200); assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id: added(big).id } })).specs, null)
})
test('each website has its own design: pages to search on one, the feed on the other, and the owner can change it', async () => {
  const get = async (host: string, path: string) => (await call(host, path)).text
  const feed = /data-feed-page/, shop = /data-testid="shop-header"/
  for (const path of ['/', '/shop', '/new', '/collections', '/visit', '/list', '/privacy', '/collections/phones']) { const t = await get(A2.host, path); assert.match(t, shop, path); assert.doesNotMatch(t, feed, path); assert.doesNotMatch(t, /wrap dress/i, path); assert.doesNotMatch(t, B_ONLY, path) }
  for (const host of [A1.host, B.shopHost]) { const t = await get(host, '/'); assert.match(t, feed); assert.doesNotMatch(t, shop) }
  const slug = /data-testid="search-card"[^>]*href="(\/p\/[^"]+)"|href="(\/p\/[^"]+)"[^>]*data-testid="search-card"/.exec(await get(A2.host, '/shop'))!
  const own = slug[1] ?? slug[2], page = await get(A2.host, own)
  assert.match(page, /data-testid="product-page"/); assert.doesNotMatch(page, feed); assert.match(page, /wa\.me\//); assert.doesNotMatch(page, /unitCost|costUsd|itemNumber|currentQuantity|Hi VYRA/)
  // Links made for the other design lead to the same thing; a product or category of the other website does not open.
  const moved = async (path: string) => { const r = await call(A2.host, path); return [r.status, r.headers.location] }
  assert.deepStrictEqual(await moved(`/?d=${own.slice(3)}`), [307, own]); assert.deepStrictEqual(await moved('/?c=phones'), [307, '/collections/phones'])
  assert.match(await get(A2.host, '/collections/dresses'), /can(&#x27;|')t be found|404|moved on/); assert.doesNotMatch(await get(A2.host, '/collections/dresses'), /wrap dress/i)
  // Only its owner changes it, only to a design there is, and the other website stays as it is.
  assert.strictEqual((await asOwner(B, `${SITES}/a2`, 'PATCH', { design: 'immersive' })).status, 404); assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { design: 'modern' })).status, 400)
  const saved = await asOwner(A, `${SITES}/a2`, 'PATCH', { design: 'immersive' }); assert.strictEqual(saved.status, 200, saved.text); assert.strictEqual(JSON.parse(saved.text).site.design, 'immersive')
  assert.match(await get(A2.host, '/'), feed); assert.match(await get(A2.host, own), feed); assert.match(await get(A1.host, '/'), feed)
  assert.strictEqual((await asOwner(A, `${SITES}/a1`, 'PATCH', { design: 'technology' })).status, 200)
  const fashion = await get(A1.host, '/'); assert.match(fashion, shop); assert.match(await get(A1.host, '/search?q=wrap+dress'), /data-testid="search-card"[\s\S]*wrap dress/i); assert.match(fashion, /pieces/); only(fashion, A_ONLY, B_ONLY, 'A1')
  assert.strictEqual((await asOwner(A, `${SITES}/a1`, 'PATCH', { design: 'classic' })).status, 200)
  for (const path of ['/', '/shop', '/collections/dresses', '/p/piece-1', '/search', '/visit', '/list']) { const t = await get(A1.host, path); assert.match(t, /data-design="classic"/, path); assert.match(t, shop, path); assert.doesNotMatch(t, feed, path); only(t, A_ONLY, B_ONLY, path) }
  assert.match(await get(A1.host, '/'), /data-testid="home-cover"/); assert.doesNotMatch(await get(A2.host, '/'), /data-design="classic"/)
  // A business with one website: its owner's preview of an unpublished product works in this design too.
  assert.strictEqual((await asOwner(B, `${SITES}/b1`, 'PATCH', { design: 'technology' })).status, 200)
  const made = JSON.parse((await asOwner(B, '/api/website/products/5/preview-token', 'POST', {})).text), token = made.token ?? new URL(made.url, 'http://x').searchParams.get('preview')
  const draft = await get(B.shopHost, `/p/draft-b?preview=${token}`); assert.match(draft, /Secret draft B/); assert.match(draft, /data-testid="product-page"/); assert.match(draft, /Preview, not public/)
  assert.doesNotMatch(await get(B.shopHost, '/p/draft-b'), /Secret draft B/); assert.strictEqual((await asOwner(B, `${SITES}/b1`, 'PATCH', { design: 'immersive' })).status, 200)
  for (const [id, design] of [['a1', 'immersive'], ['a2', 'technology']]) assert.strictEqual((await asOwner(A, `${SITES}/${id}`, 'PATCH', { design })).status, 200)
})
test('the owner tries a design on the real website: only they see it, on that website only, and nothing is saved', async () => {
  const design = async (host: string, cookie = '', path = '/') => { const t = (await call(host, path, { cookie })).text; return [/data-testid="shop-header"/.test(t) ? 'technology' : /data-feed-page/.test(t) ? 'immersive' : '?', /--color-brand-olive:(#\w+)/.exec(t)?.[1], /data-look-note/.test(t)] }
  const saved = async () => JSON.stringify(await db.a.website.findMany({ orderBy: { id: 'asc' } })), was = await saved(), before = await design(A1.host)
  const look = { design: 'technology', mainColour: '#1d5fd1', background: 'white' }
  const made = await asOwner(A, `${SITES}/a1/look`, 'POST', look); assert.strictEqual(made.status, 200, made.text)
  const link = new URL(JSON.parse(made.text).url); assert.strictEqual(link.host, A1.host)
  const start = async (host: string, path = link.pathname + link.search) => { const r = await call(host, path); assert.strictEqual(r.status, 303); assert.strictEqual(r.headers.location, '/'); return r.headers['set-cookie']![0] }
  const set = await start(A1.host); assert.match(set, /HttpOnly; SameSite=Lax; Max-Age=1800/); const cookie = set.split(';')[0]
  // Customers just before, at the same time and just after: exactly what they had, also where the answer is kept for others.
  const [mine, theirs] = await Promise.all([design(A1.host, cookie), design(A1.host)]); assert.deepStrictEqual(mine, ['technology', '#1d5fd1', true]); assert.deepStrictEqual(theirs, before)
  for (const path of ['/shop', '/collections/dresses', '/p/piece-1']) { assert.strictEqual((await design(A1.host, cookie, path))[0], 'technology', path); assert.deepStrictEqual(await design(A1.host, '', path), before, path) }
  assert.strictEqual((await call(A1.host, '/search', { cookie })).status, 200); assert.strictEqual((await call(A1.host, '/api/public/products', { cookie })).text, (await call(A1.host, '/api/public/products')).text)
  assert.strictEqual(await saved(), was)
  // Not on another website or business, not when changed, and not after Stop.
  for (const host of [A2.host, B.shopHost]) { assert.match(await start(host), /vyra_look=;.*Max-Age=0/, host); assert.strictEqual((await design(host, cookie))[2], false, host) }
  assert.deepStrictEqual(await design(A1.host, cookie.slice(0, -4) + 'AAAA'), before); assert.match(await start(A1.host, '/?look=nonsense'), /Max-Age=0/); assert.match(await start(A1.host, '/?look=off'), /Max-Age=0/)
  assert.strictEqual((await asOwner(B, `${SITES}/a1/look`, 'POST', look)).status, 404); assert.strictEqual((await asOwner(A, `${SITES}/a1/look`, 'POST', { mainColour: 'red;}' })).status, 400)
  const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
  assert.strictEqual((await call(A.adminHost, `${SITES}/a1/look`, { cookie: staff, json: look })).status, 403)
  // A business with one website keeps its brand in its back office too, which must not change.
  const one = new URL(JSON.parse((await asOwner(B, `${SITES}/b1/look`, 'POST', look)).text).url), own = (await start(B.shopHost, one.pathname + one.search)).split(';')[0]
  assert.strictEqual((await design(B.shopHost, own))[0], 'technology'); assert.strictEqual((await design(B.shopHost))[0], 'immersive'); assert.doesNotMatch((await call(B.adminHost, '/', { cookie: own })).text, /1d5fd1/)
})
test('a customer\'s list is answered only from the website it is on, and nothing about stock or cost is told', async () => {
  const manifest = JSON.parse(await readFile(path.join(__dirname, '..', '..', '.next', 'server', 'server-reference-manifest.json'), 'utf8')) as { node: Record<string, { exportedName?: string }> }
  const id = Object.entries(manifest.node).find(([, v]) => v.exportedName === 'loadListAction')?.[0]
  assert.ok(id, 'the list action is in the build')
  const ask = async (host: string, slugs: unknown) => { const r = await call(host, '/list', { json: [slugs], headers: { 'next-action': id } }); assert.strictEqual(r.status, 200, r.text.slice(0, 200)); return r.text }
  const before = await db.a.product.findMany({ select: { id: true, currentQuantity: true }, orderBy: { id: 'asc' } })
  const all = ['piece-1', 'piece-2', 'piece-3', 'piece-4', 'draft-a', 'draft-b', 'no-such-product']
  const [a1, a2, b1] = [await ask(A1.host, all), await ask(A2.host, all), await ask(B.shopHost, all)]
  assert.match(a1, /wrap dress/i); assert.doesNotMatch(a2, /wrap dress/i)
  only(a1, A_ONLY, B_ONLY, 'A1'); only(a2, A_ONLY, B_ONLY, 'A2'); only(b1, B_ONLY, A_ONLY, 'B')
  for (const t of [a1, a2, b1]) { assert.doesNotMatch(t, /draft/i); assert.doesNotMatch(t, /unitCost|costUsd|itemNumber|currentQuantity/) }
  for (const strange of [null, 'piece-1', { a: 1 }, [5, null, '../x', 'x'.repeat(5000)]]) assert.doesNotMatch(await ask(A1.host, strange), /wrap dress/i)
  assert.deepStrictEqual(await db.a.product.findMany({ select: { id: true, currentQuantity: true }, orderBy: { id: 'asc' } }), before)
  for (const host of [A1.host, A2.host, B.shopHost]) assert.match((await call(host, '/list')).text, /Your list/)
})
test('websites screen: a business with one website sets its name and number, and keeps its catalogue', async () => {
  const r = await asOwner(B, `${SITES}/b1`, 'PATCH', { tagline: 'Shirts made well', whatsappNumber: '+263770000033' })
  assert.strictEqual(r.status, 200, r.text)
  const page = (await call(B.shopHost, '/p/piece-1')).text
  assert.match(page, /wa\.me\/263770000033/); assert.match((await call(B.shopHost, '/')).text, /Shirts made well/)
  assert.strictEqual((await asOwner(B, `${SITES}/b1/products/1`, 'PUT', offer())).status, 400)
})
test('the owner downloads everything about the business: complete, only theirs, and no password in it', async () => {
  const EXPORT = '/api/business/export', dir = await mkdtemp(path.join(os.tmpdir(), 'vyra-export-'))
  const sale = await db.a.sale.create({ data: { saleDate: new Date('2026-12-28T22:30:00Z'), paymentType: 'CREDIT', customerName: '=HYPERLINK("http://x")', customerPhone: '+263771234567', totalAmount: 40, creditAmount: 40, createdBy: 'owner', items: { create: [{ productId: 1, quantity: 2, unitPrice: 20, totalAmount: 40 }] } } })
  const gone = await db.a.marketingContact.create({ data: { name: 'Erased Person', source: 'MANUAL', createdBy: 'owner', erasedAt: new Date() } })
  /** File name to its text, or to "sha256" for a picture. */
  const read = async (b: typeof A, query = '') => {
    const r = await call(b.adminHost, EXPORT + query, { cookie: cookie[b.id] }); assert.strictEqual(r.status, 200, r.text.slice(0, 200)); assert.match(r.headers['content-disposition']!, /^attachment; filename="[a-z0-9-]+\.zip"$/); assert.match(r.headers['cache-control']!, /no-store/)
    const file = path.join(dir, `${b.id}.zip`); await writeFile(file, r.bytes)
    const out = spawnSync('python3', ['-I', '-c', 'import sys,zipfile,json,hashlib;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;assert len(z.namelist())==len(set(z.namelist()));print(json.dumps({n:(z.read(n).decode("utf-8-sig") if n.endswith((".csv",".txt")) else hashlib.sha256(z.read(n)).hexdigest()) for n in z.namelist()}))', file], { encoding: 'utf8', maxBuffer: 1e9 })
    assert.strictEqual(out.status, 0, out.stderr); return JSON.parse(out.stdout) as Record<string, string>
  }
  const rows = (csv: string) => csv.trim().split('\r\n').length - 1
  try {
    const a = await read(A, '?photos=1'), tables = (x: Record<string, string>) => Object.entries(x).filter(([n]) => /\.(csv|txt)$/.test(n)).map(([, t]) => t).join('\n')
    only(tables(a), A_ONLY, B_ONLY, 'A'); only(tables(await read(B, '?photos=1')), B_ONLY, A_ONLY, 'B')
    assert.strictEqual(rows(a['products.csv']), await db.a.product.count()); assert.strictEqual(rows(a['sales.csv']), await db.a.sale.count()); assert.strictEqual(rows(a['sale-items.csv']), await db.a.saleItem.count()); assert.strictEqual(rows(a['stock-changes.csv']), await db.a.stockMovement.count())
    // In the shop's own time, and nothing a spreadsheet would run.
    assert.match(a['sales.csv'], new RegExp(`^${sale.id},2026-12-29 00:30,Credit,"'=HYPERLINK\\(""http://x""\\)",'\\+263771234567,40,0,40,`, 'm'))
    const text = tables(a); for (const u of await db.a.user.findMany()) assert.ok(!text.includes(u.password)); assert.doesNotMatch(text, /\$2[aby]\$|Erased Person|postgres|costMicro/); assert.match(a['staff.csv'], /helper/)
    // Every photo of every product, byte for byte.
    const keys = new Set((await db.a.productImage.findMany()).map((i) => i.imageKey)), store = path.join(state.mediaRoot, 'a'), { createHash } = await import('node:crypto'), have = new Set(Object.entries(a).filter(([n]) => n.endsWith('.webp')).map(([, h]) => h))
    assert.ok(keys.size > 0); for (const k of keys) { const bytes = await readFile(path.join(store, k)).catch(() => null); if (bytes) assert.ok(have.has(createHash('sha256').update(bytes).digest('hex')), k); else assert.match(a['NOT INCLUDED.csv'], /Not found/) }
    const small = await read(A); assert.ok(Object.keys(small).every((n) => /\.(csv|txt)$/.test(n))); assert.match(small['READ ME.txt'], /Photos and videos are not in this file/)
    const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
    for (const [cookies, status] of [[staff, 403], [undefined, 401], [cookie.b, 401]] as const) assert.strictEqual((await call(A.adminHost, `${EXPORT}?photos=1`, { cookie: cookies })).status, status)
    assert.strictEqual((await call(A.shopHost, EXPORT)).status, 404); assert.strictEqual((await call(A.adminHost, '/settings/your-data', { cookie: cookie.a })).status, 200)
  } finally { await rm(dir, { recursive: true, force: true }); await db.a.saleItem.deleteMany({ where: { saleId: sale.id } }); await db.a.sale.delete({ where: { id: sale.id } }); await db.a.marketingContact.delete({ where: { id: gone.id } }) }
})
test('a website that is not paid goes offline on day 8 and comes back when paid; the other website, the shop and the products do not change', async () => {
  const PLAN = '/api/business/plan', today = planDay(), ago = (n: number) => addShopDays(today, -n), a1 = 'website:a1'
  const until = (n: number) => db.a.servicePlan.upsert({ where: { service: a1 }, update: { paidUntil: shopDayDate(ago(n)) }, create: { service: a1, paidUntil: shopDayDate(ago(n)) } })
  const open = async () => [(await call(A1.host, '/')).status, (await call(A2.host, '/')).status, (await call(B.shopHost, '/')).status]
  const before = await db.a.product.count(), offers = await db.a.websiteOffer.count()
  try {
    await until(7); assert.deepStrictEqual(await open(), [200, 200, 200])
    await until(8); assert.deepStrictEqual(await open(), [503, 200, 200])
    // Nothing of it is served: not a product, a picture, a list, or the office's address in its place.
    for (const p of ['/p/piece-1', '/api/public/products', '/sitemap.xml', '/manifest.webmanifest']) { const r = await call(A1.host, p); assert.strictEqual(r.status, 503, p); assert.match(r.text, /closed for now/); assert.doesNotMatch(r.text, /paid|USD|\$/i) }
    assert.strictEqual((await asOwner(A, '/api/products', 'GET')).status, 200); assert.strictEqual((await asOwner(A, '/api/business/export', 'GET')).status, 200)
    // The owner cannot get round the payment; somebody at Vyra writes it down, once.
    assert.strictEqual((await asOwner(A, PLAN, 'POST', { service: a1, action: 'stop' })).status, 200); assert.strictEqual((await asOwner(A, PLAN, 'POST', { service: a1, action: 'keep' })).status, 409)
    const next = addShopDays(today, 30), both = await Promise.all([1, 2, 3].map(() => pay(db.a, a1, next, 'R-1', 'USD 30.00', 'vyra')))
    assert.ok(both.every((p) => p.paidUntil === next && !p.stoppedOn)); assert.strictEqual(await db.a.servicePlanChange.count({ where: { kind: 'PAID' } }), 1); assert.deepStrictEqual(await open(), [200, 200, 200])
    await assert.rejects(pay(db.a, a1, addShopDays(next, 30), 'R-1', 'USD 30.00', 'vyra'), /other details/); await assert.rejects(pay(db.a, a1, next, 'R-2', 'USD 30.00', 'vyra'), /already paid/); await assert.rejects(pay(db.a, a1, '2027-02-30', 'R-3', 'USD 30.00', 'vyra'), /2027-01-31/)
    assert.deepStrictEqual([await db.a.product.count(), await db.a.websiteOffer.count()], [before, offers])
    await assert.rejects(db.a.$executeRaw`DELETE FROM "ServicePlanChange"`, /never edited/); await assert.rejects(db.a.$executeRaw`UPDATE "ServicePlanChange" SET actor = 'x'`, /never edited/)
    // After the last kept day: a notice only when nothing is on hold. No command removes anything.
    await until(90); await assert.rejects(noteNotice(db.a, a1, 'WhatsApp', 'vyra'), /Too early/); await until(91); await hold(db.a, a1, 'Dispute', 'vyra'); await assert.rejects(noteNotice(db.a, a1, 'WhatsApp', 'vyra'), /on hold/)
    await release(db.a, a1, 'Settled', 'vyra'); assert.strictEqual((await noteNotice(db.a, a1, 'WhatsApp', 'vyra')).noticeOn, today); assert.strictEqual((await pay(db.a, a1, next, 'R-4', 'USD 30.00', 'vyra')).noticeOn, null); assert.strictEqual((await call(A1.host, '/')).status, 200)
    await startTrial(db.a, 'website:a2', 'vyra'); await assert.rejects(startTrial(db.a, a1, 'vyra'), /had its free trial/)
  } finally { await db.a.servicePlan.deleteMany() }
})
test('bills: only the owner, only their own, and the price on the screen is the price of the bill', async () => {
  const BILLS = '/api/business/bills', today = planDay(), want = { kind: 'period', months: 1, websites: [{ service: 'website:a1', tier: 'plus' }, { service: 'website:a2', tier: 'plus' }] }
  const post = (who: typeof A, body: object) => asOwner(who, BILLS, 'POST', body), bills = async (who: typeof A) => JSON.parse((await asOwner(who, '/api/business/plan', 'GET')).text).billing
  assert.strictEqual((await post(A, { action: 'price', want })).status, 404, 'no bills without the accounts of Vyra'); assert.strictEqual(await bills(A), null)
  process.env.VYRA_BILLING = JSON.stringify({ seller: { name: 'Vyra (made up)', address: 'Harare' }, accounts: [{ id: 'ecocash', name: 'EcoCash', to: '077 000 0000', holder: 'Example' }], test: true })
  try {
    await db.a.servicePlan.deleteMany(); const m = await helper('MANAGER', 'biller', '0775550046')
    for (const [c, code] of [[m.cookie, 403], [undefined, 401]] as const) assert.strictEqual((await call(A.adminHost, BILLS, { cookie: c, json: { action: 'price', want } })).status, code)
    const price = JSON.parse((await post(A, { action: 'price', want })).text); assert.strictEqual(price.cents, 5400); assert.strictEqual((await bills(A)).bills.length, 0)
    assert.strictEqual((await post(A, { action: 'make', want, cents: 100 })).status, 409); assert.strictEqual((await post(A, { action: 'make', want })).status, 400); assert.strictEqual((await post(A, { action: 'make', want: { kind: 'setup', service: 'website:a1', level: 'assisted' }, cents: 5000 })).status, 400)
    assert.strictEqual((await post(B, { action: 'price', want })).status, 404, 'websites of another business')
    const made = await Promise.all([1, 2, 3].map(() => post(A, { action: 'make', want, cents: 5400 }))); assert.deepStrictEqual(made.map((r) => r.status).sort(), [200, 409, 409]); const { number } = JSON.parse(made.find((r) => r.status === 200)!.text); assert.match(number, /^V-/)
    for (const action of ['cancel', 'said']) assert.strictEqual((await post(B, { action, number, reference: 'MP-1234' })).status, 404); assert.strictEqual((await bills(B)).bills.length, 0)
    assert.strictEqual((await post(A, { action: 'said', number, reference: '1' })).status, 400); assert.strictEqual(JSON.parse((await post(A, { action: 'said', number, reference: 'mp 1234' })).text).bills[0].state, 'said'); assert.strictEqual((await post(A, { action: 'paid', number })).status, 400, 'the app cannot say that money arrived')
    assert.strictEqual(await db.a.servicePlan.count(), 0); assert.strictEqual((await call(A.adminHost, `/settings/your-plan/bills/${number}`, { cookie: cookie.a })).status, 200)
    const id = /^V-(.+)-\d+$/.exec(number)![1].toLowerCase(), money = { number, cents: 5400, currency: 'USD', paidTo: 'ecocash', paidOn: today, reference: 'MP1234' }; await assert.rejects(settle(db.b, id, money, 'vyra'), /no bill/); await settle(db.a, id, money, 'vyra')
    const bill = (await bills(A)).bills[0]; assert.deepStrictEqual([bill.state, bill.paid.reference, bill.cents], ['paid', 'MP1234', 5400]); assert.strictEqual(await db.a.servicePlan.count({ where: { tier: 'plus' } }), 2)
    // Credits: asking makes the bill, taking the wish back cancels it.
    const CREDITS = '/api/studio/credits'; await db.a.studioCreditRequest.updateMany({ where: { endedAt: null }, data: { endedAt: new Date(), ending: 'TAKEN_BACK' } }); const asked = JSON.parse((await asOwner(A, CREDITS, 'POST', { action: 'ask', credits: 500 })).text).balance.request; assert.match(asked.bill, /^V-/); assert.strictEqual((await bills(A)).bills[0].cents, 500)
    assert.strictEqual(JSON.parse((await asOwner(A, CREDITS, 'POST', { action: 'take-back' })).text).balance.request, null); assert.strictEqual((await bills(A)).bills[0].state, 'cancelled'); assert.deepStrictEqual((await reconcile(db.a)).wrong, [])
  } finally { delete process.env.VYRA_BILLING; await db.a.servicePlan.deleteMany() }
})
test('the owner gets each message from Vyra once; staff and the other business see none of it', async () => {
  const PLAN = '/api/business/plan', MSG = '/api/business/messages', today = planDay(), a1 = 'website:a1'
  const mine = async (who = A) => JSON.parse((await asOwner(who, PLAN, 'GET')).text) as { messages: { id: number; kind: string; title: string; text: string; seen: boolean }[]; phone: string | null }
  const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
  try {
    await db.a.ownerMessage.deleteMany(); await db.b.ownerMessage.deleteMany()
    await db.a.servicePlan.create({ data: { service: a1, paidUntil: shopDayDate(addShopDays(today, -2)) } })
    await Promise.all([1, 2, 3, 4].map(() => mine())) // four screens at once
    const late = (await mine()).messages.filter((m) => m.kind === 'late'); assert.strictEqual(late.length, 1); assert.match(late[0].title, /payment is late$/); assert.strictEqual(late[0].seen, false)
    assert.strictEqual((await asOwner(A, MSG, 'POST', { seen: late[0].id })).status, 200); assert.strictEqual((await mine()).messages.find((m) => m.id === late[0].id)!.seen, true)
    await pay(db.a, a1, addShopDays(today, 30), 'MSG-1', 'USD 15.00', 'vyra'); const got = (await mine()).messages.find((m) => m.kind === 'paid' && !m.seen)!; assert.match(got.text, /We received USD 15\.00\./)
    assert.ok(!(await mine(B)).messages.some((m) => ['late', 'paid'].includes(m.kind)))
    // The number: checked, kept, taken away; never on a customer's screen.
    const bad = await asOwner(A, MSG, 'POST', { phone: '12' }); assert.strictEqual(bad.status, 400); assert.match(bad.text, /WhatsApp number/)
    assert.strictEqual((await asOwner(A, MSG, 'POST', { phone: '077 555 0199' })).status, 200); assert.strictEqual((await mine()).phone, '+263775550199'); assert.strictEqual((await mine(B)).phone, null)
    assert.doesNotMatch((await call(A1.host, '/')).text, /775550199/)
    assert.strictEqual((await asOwner(A, MSG, 'POST', { phone: '' })).status, 200); assert.strictEqual((await mine()).phone, null)
    // ZP-1668: the email address for notices and "only what I must know": checked, the owner's own, never the other business's.
    const choices = async (who = A) => { const p = JSON.parse((await asOwner(who, PLAN, 'GET')).text); return [p.email, p.optionalOff] }
    for (const email of ['tendai', 'a@b.example, c@d.example', 5]) { const r = await asOwner(A, MSG, 'POST', { email }); assert.strictEqual(r.status, 400); assert.match(r.text, /email address/) }
    assert.deepStrictEqual(JSON.parse((await asOwner(A, MSG, 'POST', { email: ' Owner@Moyo.Example ' })).text), { email: 'owner@moyo.example', optionalOff: false })
    assert.deepStrictEqual(JSON.parse((await asOwner(A, MSG, 'POST', { optionalOff: true })).text), { email: 'owner@moyo.example', optionalOff: true })
    assert.deepStrictEqual(await choices(), ['owner@moyo.example', true]); assert.deepStrictEqual(await choices(B), [null, false]); assert.doesNotMatch((await call(A1.host, '/')).text, /owner@moyo/)
    assert.strictEqual((await call(A.adminHost, MSG, { cookie: staff, json: { email: 'staff@moyo.example' } })).status, 403)
    assert.deepStrictEqual(JSON.parse((await asOwner(A, MSG, 'POST', { email: '', optionalOff: false })).text), { email: null, optionalOff: false })
    for (const body of [{}, { seen: -1 }, { seen: 'x' }, { seen: 2 ** 40 }]) assert.strictEqual((await asOwner(A, MSG, 'POST', body)).status, 400)
    assert.strictEqual((await call(A.adminHost, MSG, { cookie: staff, json: { seen: 1 } })).status, 403); assert.strictEqual((await call(A.adminHost, MSG, { json: { seen: 1 } })).status, 401)
  } finally { await db.a.servicePlan.deleteMany(); await db.a.ownerMessage.deleteMany(); await db.b.ownerMessage.deleteMany() }
})
test('the owner stops one website and takes it back; staff and other businesses cannot', async () => {
  const PLAN = '/api/business/plan', body = { service: 'website:a2', action: 'stop' }
  const staff = (await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).headers['set-cookie']![0].split(';')[0]
  try {
    assert.strictEqual((await call(A.adminHost, PLAN)).status, 401); assert.strictEqual((await call(A.adminHost, PLAN, { cookie: staff })).status, 403)
    assert.strictEqual((await asOwner(B, PLAN, 'POST', body)).status, 404); assert.strictEqual((await asOwner(A, PLAN, 'POST', { ...body, action: 'pay' })).status, 400)
    const seen = JSON.parse((await asOwner(A, PLAN, 'GET')).text); assert.deepStrictEqual(seen.websites.map((w: { service: string }) => w.service), ['website:a1', 'website:a2'])
    const r = await asOwner(A, PLAN, 'POST', body); assert.strictEqual(r.status, 200, r.text); assert.doesNotMatch(r.text, /hold|notice/)
    assert.strictEqual((await call(A2.host, '/')).status, 200) // to the end of today
    await db.a.servicePlan.update({ where: { service: 'website:a2' }, data: { stoppedOn: shopDayDate(addShopDays(planDay(), -1)) } })
    assert.deepStrictEqual([(await call(A2.host, '/')).status, (await call(A1.host, '/')).status], [503, 200])
    assert.strictEqual((await asOwner(A, PLAN, 'POST', { ...body, action: 'keep' })).status, 200); assert.strictEqual((await call(A2.host, '/')).status, 200)
  } finally { await db.a.servicePlan.deleteMany() }
})
test('AI photos off: nothing new is made and no credit is used; websites, credits and finished work stay', async () => {
  const PLAN = '/api/business/plan', credits = async () => { const { available, held } = await db.a.studioAccount.findUniqueOrThrow({ where: { id: 1 } }); return [available, held] }
  const before = await credits(), drafts = await db.a.captureDraft.count()
  try {
    assert.strictEqual((await asOwner(A, PLAN, 'POST', { service: 'studio', action: 'stop' })).status, 200)
    const b = 'x'.repeat(20), form = `--${b}\r\ncontent-disposition: form-data; name="imageMode"\r\n\r\nAI\r\n--${b}--\r\n`
    const r = await call(A.adminHost, '/api/capture', { raw: form, headers: { 'content-type': `multipart/form-data; boundary=${b}` }, cookie: cookie.a }); assert.strictEqual(r.status, 409, r.text); assert.match(r.text, /turned AI photos off/)
    assert.strictEqual(JSON.parse((await asOwner(A, '/api/studio/credits', 'GET')).text).balance.off, true); assert.strictEqual((await call(A1.host, '/')).status, 200)
    assert.deepStrictEqual([await credits(), await db.a.captureDraft.count()], [before, drafts])
    assert.strictEqual((await asOwner(A, PLAN, 'POST', { service: 'studio', action: 'keep' })).status, 200); assert.strictEqual(JSON.parse((await asOwner(A, '/api/studio/credits', 'GET')).text).balance.off, false)
  } finally { await db.a.servicePlan.deleteMany() }
})
const TEAM = '/api/business/team'
const asCookie = (r: Reply) => r.headers['set-cookie']![0].split(';')[0]
/** Invites somebody at A and opens their link: their own session. */
async function helper(role: string, username: string, phone: string): Promise<{ id: number; cookie: string }> {
  const made = await asOwner(A, TEAM, 'POST', { action: 'invite', fullName: `Made up ${username}`, phone, role }); assert.strictEqual(made.status, 200, made.text)
  const token = JSON.parse(made.text).link.url.split('#')[1]
  const r = await call(A.adminHost, '/api/auth/join', { json: { token, phone, username, password: 'a made up sentence' } }); assert.strictEqual(r.status, 200, r.text)
  return { id: JSON.parse(r.text).user.id, cookie: asCookie(r) }
}
test('an invitation: for one phone number, once, for three days, and only at its own business', async () => {
  const invite = async (o: object = {}) => { const r = await asOwner(A, TEAM, 'POST', { action: 'invite', fullName: 'Tariro Made Up', phone: '077 555 0001', role: 'STAFF', ...o }); return { ...r, link: JSON.parse(r.text).link as { url: string; phone: string } } }
  const join = (token: string, o: object = {}, host = A.adminHost) => call(host, '/api/auth/join', { json: { token, phone: '0775550001', username: 'Tariro', password: 'a made up sentence', ...o } })
  for (const [wrong, field] of [[{ fullName: ' ' }, 'fullName'], [{ phone: '12' }, 'phone'], [{ role: 'OWNER' }, 'role'], [{ role: 'x' }, 'role']] as const) { const r = await invite(wrong); assert.strictEqual(r.status, 400); assert.ok(JSON.parse(r.text).fieldErrors[field]) }
  const first = await invite(), token = first.link.url.split('#')[1]; assert.strictEqual(first.link.phone, '+263775550001'); assert.ok(first.link.url.startsWith(`https://${A.adminHost}/join#`))
  // Nobody can read the link again: not in the list, not in the database.
  assert.ok(!(await asOwner(A, TEAM, 'GET')).text.includes(token)); assert.ok(!JSON.stringify(await db.a.teamInvite.findMany()).includes(token))
  assert.strictEqual((await join(token, {}, B.adminHost)).status, 404); assert.strictEqual((await call(A1.host, '/join')).status, 404); assert.strictEqual((await call(A1.host, '/api/auth/join', { json: { token } })).status, 404)
  assert.strictEqual((await call(A.adminHost, '/join')).status, 200)
  const seen = JSON.parse((await call(A.adminHost, '/api/auth/join', { json: { token } })).text); assert.deepStrictEqual(seen, { fullName: 'Tariro Made Up', role: 'STAFF', username: null })
  // What they typed wrong does not use up the link; a wrong number does, at the fifth try.
  assert.strictEqual((await join(token, { username: 'owner' })).status, 409); assert.strictEqual((await join(token, { password: 'short' })).status, 400); assert.strictEqual((await join(token, { username: 'a b' })).status, 400)
  for (let i = 0; i < 5; i++) assert.strictEqual((await join(token, { phone: '0775550009' })).status, 400)
  assert.strictEqual((await join(token)).status, 404)
  // A second link ends the first; both at once make one person.
  const old = (await invite()).link.url.split('#')[1], now = (await invite()).link.url.split('#')[1]; assert.strictEqual((await join(old)).status, 404)
  const both = await Promise.all([join(now), join(now, { username: 'tariro2' }), join(now, { username: 'tariro3' })]); assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 404, 404])
  assert.strictEqual(await db.a.user.count({ where: { phone: '+263775550001' } }), 1); assert.strictEqual((await join(now)).status, 404); assert.strictEqual((await invite()).status, 409)
  // Too old, and taken back.
  const late = (await invite({ phone: '0775550002' })).link.url.split('#')[1]; await db.a.teamInvite.updateMany({ where: { phone: '+263775550002' }, data: { expiresAt: new Date(Date.now() - 1000) } }); assert.strictEqual((await join(late, { phone: '0775550002' })).status, 404)
  const back = await invite({ phone: '0775550003' }), id = JSON.parse(back.text).team.invites.find((i: { phone: string }) => i.phone === '+263775550003').id; assert.strictEqual((await asOwner(A, TEAM, 'POST', { action: 'withdraw', inviteId: id })).status, 200); assert.strictEqual((await join(back.link.url.split('#')[1], { phone: '0775550003' })).status, 404)
  await assert.rejects(db.a.$executeRaw`DELETE FROM "TeamChange"`, /never edited/); assert.strictEqual(await db.b.user.count({ where: { phone: { not: null } } }), 0)
})
test('a removed person is out at once, a new role counts at once, and the owner stays', async () => {
  const p = await helper('STAFF', 'rudo', '0775550010'), me = () => call(A.adminHost, '/api/auth/session', { cookie: p.cookie }), act = (body: object, b = A) => asOwner(b, TEAM, 'POST', body)
  const sell = () => call(A.adminHost, '/api/sales?date=2026-01-01', { cookie: p.cookie }); assert.strictEqual((await sell()).status, 200)
  assert.strictEqual((await call(A.adminHost, TEAM, { cookie: p.cookie })).status, 403); assert.strictEqual((await call(A.adminHost, TEAM, { cookie: p.cookie, json: { action: 'role', userId: p.id, role: 'MANAGER' } })).status, 403)
  assert.strictEqual((await act({ action: 'role', userId: p.id, role: 'CREATOR' })).status, 200); assert.strictEqual((await sell()).status, 403); assert.match((await me()).text, /CREATOR/)
  assert.strictEqual((await act({ action: 'remove', userId: p.id })).status, 200); assert.strictEqual((await me()).status, 401); assert.strictEqual((await call(A.adminHost, '/api/products', { cookie: p.cookie })).status, 401)
  const signIn = (password: string) => call(A.adminHost, '/api/auth/login', { json: { username: ' Rudo', password } }); assert.strictEqual((await signIn('a made up sentence')).status, 401)
  assert.strictEqual((await act({ action: 'new-link', userId: p.id })).status, 409)
  // Back again: they sign in anew; the session from before stays over.
  assert.strictEqual((await act({ action: 'let-back', userId: p.id })).status, 200); assert.strictEqual((await me()).status, 401); const again = await signIn('a made up sentence'); assert.strictEqual(again.status, 200)
  // A new password by link ends the sessions of the old one.
  await db.a.$executeRaw`SELECT pg_sleep(1.1)`
  const link = JSON.parse((await act({ action: 'new-link', userId: p.id })).text).link.url.split('#')[1], r = await call(A.adminHost, '/api/auth/join', { json: { token: link, phone: '+263 77 555 0010', username: 'other', password: 'another made up one' } }); assert.strictEqual(r.status, 200, r.text); assert.match(r.text, /"rudo"/)
  assert.strictEqual((await call(A.adminHost, '/api/auth/session', { cookie: asCookie(again) })).status, 401); assert.strictEqual((await call(A.adminHost, '/api/auth/session', { cookie: asCookie(r) })).status, 200); assert.strictEqual((await signIn('a made up sentence')).status, 401)
  // Their own change of password: this phone stays in, others are out.
  await db.a.$executeRaw`SELECT pg_sleep(1.1)`
  const own = await call(A.adminHost, '/api/auth/change-password', { cookie: asCookie(r), json: { currentPassword: 'another made up one', newPassword: 'a third made up one' } }); assert.strictEqual(own.status, 200, own.text); assert.strictEqual((await call(A.adminHost, '/api/auth/session', { cookie: asCookie(own) })).status, 200); assert.strictEqual((await call(A.adminHost, '/api/auth/session', { cookie: asCookie(r) })).status, 401)
  const owner = (await db.a.user.findFirstOrThrow({ where: { role: 'OWNER' } })).id
  for (const body of [{ action: 'remove', userId: owner }, { action: 'role', userId: owner, role: 'STAFF' }, { action: 'new-link', userId: owner, phone: '0775550011' }]) assert.strictEqual((await act(body)).status, 409)
  // The other business has no such person, and nobody with this number.
  assert.strictEqual((await act({ action: 'remove', userId: 999999 })).status, 404); assert.strictEqual((await act({ action: 'remove', userId: p.id }, B)).status, 404); assert.strictEqual((await call(A.adminHost, '/api/auth/session', { cookie: asCookie(own) })).status, 200)
})
test('wrong passwords are slowed down at one business only, and nothing tells which names exist', async () => {
  const sign = (b: typeof A, username: string, password: string, ip = '203.0.113.5') => call(b.adminHost, '/api/auth/login', { json: { username, password }, headers: { 'x-forwarded-for': ip } })
  const tries = await Promise.all(Array.from({ length: 12 }, () => sign(A, 'owner', 'wrong'))); assert.strictEqual(tries.filter((r) => r.status === 401).length, 5); assert.strictEqual(tries.filter((r) => r.status === 429).length, 7)
  const no = await sign(A, 'owner', A.password); assert.strictEqual(no.status, 429); assert.match(no.text, /Wait a minute/); assert.ok(Number(no.headers['retry-after']) > 0)
  assert.strictEqual((await sign(A, 'owner', A.password, '203.0.113.6')).status, 200); assert.strictEqual((await sign(B, 'owner', B.password)).status, 200); assert.strictEqual((await asOwner(A, '/api/products', 'GET')).status, 200)
  const nobody = await Promise.all(Array.from({ length: 7 }, () => sign(A, 'no-such-name', 'wrong'))); assert.deepStrictEqual([nobody.filter((r) => r.status === 401).length, new Set(nobody.filter((r) => r.status === 401).map((r) => r.text)).size], [5, 1]); assert.strictEqual(nobody.find((r) => r.status === 401)!.text, tries.find((r) => r.status === 401)!.text)
})
test('second step: the password alone is not enough, a code works once, and a new link is the way back', async () => {
  const STEP = '/api/auth/second-step', h = await helper('VIEWER', 'careful', '0775550030'), password = 'a made up sentence'
  let ip = 0; const from = () => ({ 'x-forwarded-for': `203.0.113.${100 + (ip++ % 100)}` })
  const post = (json: object, cookie = h.cookie) => call(A.adminHost, STEP, { cookie, json, headers: from() }), sign = (extra: object = {}, cookie?: string) => call(A.adminHost, '/api/auth/login', { json: { username: 'careful', password, ...extra }, headers: from(), cookie })
  const row = () => db.a.user.findUniqueOrThrow({ where: { username: 'careful' } }), now = (secret: string, d = 0) => codeAt(secret, stepAt(Date.now()) + d)
  const cookieOf = (r: Reply, name: string) => (r.headers['set-cookie'] ?? []).find((c) => c.startsWith(name))?.split(';')[0]
  assert.strictEqual((await sign()).status, 200, 'the helper signs in with the password'); assert.strictEqual((await call(A.adminHost, STEP)).status, 401)
  assert.strictEqual((await post({ action: 'start', password: 'wrong' })).status, 400); assert.strictEqual((await post({ action: 'on', code: '123456' })).status, 409)
  const made = await post({ action: 'start', password }); assert.strictEqual(made.status, 200, made.text); assert.match(made.headers['cache-control'] ?? '', /no-store/); const { secret, link } = JSON.parse(made.text); assert.ok(link.includes('Msasa') && link.includes(secret))
  assert.strictEqual((await sign()).status, 200, 'nothing changes before a code was typed'); assert.strictEqual((await post({ action: 'on', code: '12345' })).status, 400)
  assert.ok(!JSON.stringify(await row()).includes(secret), 'the key is locked in the database')
  const other = cookieOf(await sign(), 'auth-token')!; await new Promise((r) => setTimeout(r, 1100))
  const on = await post({ action: 'on', code: now(secret) }); assert.strictEqual(on.status, 200, on.text); const { codes } = JSON.parse(on.text) as { codes: string[] }; assert.strictEqual(new Set(codes).size, 8); const mine = cookieOf(on, 'auth-token')!
  assert.strictEqual((await call(A.adminHost, STEP, { cookie: other })).status, 401, 'other phones are out'); assert.deepStrictEqual(JSON.parse((await call(A.adminHost, STEP, { cookie: mine })).text), { on: true, spare: 8, required: false })
  const need = await sign(); assert.strictEqual(need.status, 401); assert.strictEqual(JSON.parse(need.text).needCode, true); assert.strictEqual(need.headers['set-cookie'], undefined); assert.ok(!JSON.parse((await sign({ password: 'wrong' })).text).needCode, 'a wrong password never tells that there is a code')
  assert.strictEqual((await sign({ code: now(secret) })).status, 401, 'the code that turned it on was used'); assert.strictEqual((await sign({ code: '' })).status, 401); assert.strictEqual((await sign({ code: { a: 1 } })).status, 401)
  const next = now(secret, 1), both = await Promise.all([1, 2, 3, 4].map(() => sign({ code: next }))); assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 401, 401, 401], 'one code, one sign-in')
  // Spare codes, also written without the space, once each; and a phone that is not asked again.
  const kept = await sign({ code: codes[0].replace(' ', ''), remember: true }); assert.strictEqual(kept.status, 200); assert.strictEqual((await sign({ code: codes[0] })).status, 401); const phone = cookieOf(kept, 'known-phone')!; assert.ok(kept.headers['set-cookie']!.some((c) => /known-phone.*HttpOnly/i.test(c)))
  assert.strictEqual((await sign({}, phone)).status, 200); assert.strictEqual((await sign({ password: 'wrong' }, phone)).status, 401); assert.strictEqual((await call(A.adminHost, STEP, { cookie: phone.replace(/known-phone-\d+/, 'auth-token') })).status, 401, 'it is no session')
  assert.strictEqual((await sign({}, phone.slice(0, -4) + 'AAAA')).status, 401)
  const more = await post({ action: 'spare', code: codes[1] }, mine); assert.strictEqual(more.status, 200); assert.strictEqual((await sign({ code: codes[2] })).status, 401, 'old spare codes stop')
  // Guessing: the right password does not give tries back.
  const guess = await Promise.all(Array.from({ length: 12 }, (_, i) => call(A.adminHost, '/api/auth/login', { json: { username: 'careful', password, ...(i % 2 ? { code: '000000' } : {}) }, headers: { 'x-forwarded-for': '203.0.113.77' } }))); assert.strictEqual(guess.filter((r) => r.status === 429).length, 7)
  assert.strictEqual((await post({ action: 'off', password, code: '1234567890' }, mine)).status, 400); assert.strictEqual((await post({ action: 'off', password: 'wrong', code: JSON.parse(more.text).codes[0] }, mine)).status, 400)
  // The phone is lost: the owner sends a new link; the new password signs in alone, and the remembered phone counts no more.
  const team = JSON.parse((await asOwner(A, TEAM, 'GET')).text); assert.strictEqual(JSON.stringify(team).includes('codeSecret'), false); assert.strictEqual(team.people.find((p: { username: string }) => p.username === 'careful').secondStep, true)
  const { token } = await newLink(db.a, (await row()).id, undefined, 'owner'); const fresh = 'another-made-up-password'
  assert.strictEqual((await call(A.adminHost, '/api/auth/join', { json: { token, phone: '0775550030', password: fresh } })).status, 200); assert.strictEqual((await sign({ password: fresh })).status, 200)
  assert.deepStrictEqual([(await row()).codeSecret, (await row()).codeFrom, (await row()).spareCodes], [null, null, []]); assert.deepStrictEqual((await db.a.teamChange.findMany({ where: { userId: (await row()).id, kind: { in: ['CODE_ON', 'CODE_OFF'] } }, orderBy: { id: 'asc' } })).map((c) => c.kind), ['CODE_ON', 'CODE_OFF'])
  assert.strictEqual((await call(B.adminHost, '/api/auth/login', { json: { username: 'owner', password: B.password } })).status, 200)
})
test('who only adds products cannot reach a website, credits or money; a manager can, but not the plan or the team', async () => {
  const c = await helper('CREATOR', 'creator', '0775550020'), m = await helper('MANAGER', 'manager', '0775550021'), v = await helper('VIEWER', 'viewer', '0775550022')
  const as = (p: { cookie: string }, url: string, method = 'GET', json?: unknown) => call(A.adminHost, url, { cookie: p.cookie, method, json })
  const imageKey = (await db.a.productImage.findFirstOrThrow()).imageKey, credits = await db.a.studioAccount.findUnique({ where: { id: 1 } })
  const piece = (websiteIds: string[]) => ({ name: 'Prepared piece', imageKeys: [imageKey], priceUsd: 12, quantity: 2, newCategory: 'Prepared', websiteIds })
  assert.deepStrictEqual(JSON.parse((await as(c, '/api/website/add-product')).text).websites, [])
  assert.strictEqual((await as(c, '/api/website/add-product', 'POST', piece(['a1']))).status, 403); assert.strictEqual(await db.a.product.count({ where: { publicName: 'Prepared piece' } }), 0)
  const made = await as(c, '/api/website/add-product', 'POST', piece([])); assert.strictEqual(made.status, 201, made.text); const id = JSON.parse(made.text).product.id, one = `/api/website/edit-product/${id}`
  const edit = { ...piece([]), stockWas: 2, priceUsd: 13, categoryId: (await db.a.product.findUniqueOrThrow({ where: { id } })).categoryId, newCategory: undefined }
  assert.strictEqual((await as(c, one, 'PUT', edit)).status, 200); assert.strictEqual((await as(c, one, 'PUT', { ...edit, websiteIds: ['a1'] })).status, 403); assert.strictEqual((await as(c, one, 'DELETE')).status, 403)
  for (const [url, method, json] of [['/api/website/sites/a1/products', 'POST', {}], ['/api/website/products/bulk', 'POST', { ids: [id], action: 'publish' }], ['/api/capture', 'POST', {}], ['/api/studio/credits', 'GET'], ['/api/sales', 'GET'], ['/api/cash', 'GET'], ['/api/dashboard', 'GET'], [TEAM, 'GET']] as const) assert.ok([403, 404, 405].includes((await as(c, url, method, json)).status), url)
  // The manager puts it on a website; from then on it is not the creator's to change.
  assert.strictEqual((await as(m, one, 'PUT', { ...edit, websiteIds: ['a1'] })).status, 200); assert.match((await call(A1.host, '/api/public/products')).text, /Prepared piece/)
  for (const method of ['GET', 'PUT']) assert.strictEqual((await as(c, one, method, method === 'PUT' ? edit : undefined)).status, 403)
  for (const url of [TEAM, '/api/business/plan', '/api/business/export', '/api/marketing/contacts/export']) assert.strictEqual((await as(m, url)).status, 403, url)
  assert.strictEqual((await as(m, '/api/studio/credits', 'PATCH', { monthlyLimit: null })).status, 403); assert.strictEqual((await as(m, '/api/studio/credits')).status, 200); assert.strictEqual((await as(m, '/api/debtors')).status, 200)
  for (const url of ['/api/products', '/api/dashboard', '/api/sales?date=2026-01-01', '/api/debtors']) assert.strictEqual((await as(v, url)).status, 200, url)
  assert.strictEqual((await as(v, '/api/expenses', 'POST', { amount: 1 })).status, 403); assert.strictEqual((await as(v, one)).status, 403)
  assert.strictEqual((await as(m, one, 'DELETE')).status, 200); assert.deepStrictEqual(await db.a.studioAccount.findUnique({ where: { id: 1 } }), credits)
})
test('a plan that is full refuses one more and hides nothing; the other website and business do not change', async () => {
  const PLAN = '/api/business/plan', today = planDay(), a1 = 'website:a1', mine = async () => JSON.parse((await asOwner(A, PLAN, 'GET')).text).use
  const imageKey = (await db.a.productImage.findFirstOrThrow()).imageKey, was = await db.a.website.findUniqueOrThrow({ where: { id: 'a1' } }), category = (await db.a.category.findFirstOrThrow({ where: { published: true } })).id
  const add = (name: string, websiteIds: string[]) => asOwner(A, '/api/website/add-product', 'POST', { name, imageKeys: [imageKey], priceUsd: 5, quantity: 1, categoryId: category, websiteIds })
  const shown = () => db.a.websiteOffer.count({ where: { websiteId: 'a1', live: true, product: { published: true } } })
  try {
    assert.deepStrictEqual((await mine()).websites[a1], { tier: null, next: null, products: null, visits: null, designOk: true }) // nothing chosen: as before
    await choosePlan(db.a, a1, 'essential', 'vyra', today)
    const need = 148 - (await shown())
    await db.a.product.createMany({ data: Array.from({ length: need }, (_, i) => ({ itemNumber: `FILL-${i}`, productName: `Fill ${i}`, slug: `fill-${i}`, published: true, publishedAt: new Date(), categoryId: category })) })
    await db.a.websiteOffer.createMany({ data: (await db.a.product.findMany({ where: { itemNumber: { startsWith: 'FILL-' } }, select: { id: true } })).map((p) => ({ websiteId: 'a1', productId: p.id, title: 'Fill', imageKeys: [imageKey] })) })
    // Two places left, five people adding at once: two get in, and nothing of the others is half saved.
    const products = await db.a.product.count(), r = await Promise.all(['v', 'w', 'x', 'y', 'z'].map((n) => add(`Last place ${n}`, ['a1']))); assert.deepStrictEqual(r.map((x) => x.status).sort(), [201, 201, 409, 409, 409], r.map((x) => x.text).join('\n')); assert.match(r.find((x) => x.status === 409)!.text, /room for 150/)
    assert.strictEqual(await db.a.product.count(), products + 2); assert.strictEqual(await shown(), 150); assert.deepStrictEqual((await mine()).websites[a1].products, { used: 150, limit: 150 })
    // Elsewhere it goes on: kept without a website, on the other website, and the products already there can be changed.
    assert.strictEqual((await add('Kept for later', [])).status, 201); assert.strictEqual((await add('On the other', ['a2'])).status, 201)
    const other = await db.a.product.findFirstOrThrow({ where: { productName: 'On the other' } }), on = await db.a.product.findFirstOrThrow({ where: { productName: { startsWith: 'Last place' } } })
    const offer = (id: number, live: boolean) => asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', { title: 'Changed', priceUsd: 6, imageKeys: [imageKey], live })
    assert.strictEqual((await offer(other.id, true)).status, 409); assert.strictEqual((await offer(on.id, true)).status, 200); assert.strictEqual((await call(A1.host, `/p/${on.slug}`)).status, 200)
    assert.strictEqual((await offer(on.id, false)).status, 200); assert.strictEqual((await offer(other.id, true)).status, 200)
    // Hidden everywhere and published again: it needs a place again.
    const again = (action: string) => asOwner(A, '/api/website/products/bulk', 'POST', { action, ids: [other.id] }); assert.strictEqual((await again('unpublish')).status, 200); assert.strictEqual((await offer(on.id, true)).status, 200)
    const full = JSON.parse((await again('publish')).text); assert.deepStrictEqual([full.succeeded, full.failed], [0, 1]); assert.match(full.results[0].error, /room for 150/)
    // Designs: what is there stays; a change to one outside the plan does not go through.
    const design = (d: string) => asOwner(A, `${SITES}/a1`, 'PATCH', { design: d }); await db.a.website.update({ where: { id: 'a1' }, data: { design: 'IMMERSIVE' } }); assert.strictEqual((await mine()).websites[a1].designOk, false); assert.deepStrictEqual(JSON.parse((await asOwner(A, `${SITES}/a1`, 'GET')).text).designs, ['technology', 'classic']); assert.strictEqual((await design('immersive')).status, 200)
    assert.strictEqual((await design('classic')).status, 200); const no = await design('immersive'); assert.strictEqual(no.status, 409); assert.match(no.text, /Plus plan/)
    // A bigger plan counts at once; a smaller one from the day after the last paid day.
    await pay(db.a, a1, addShopDays(today, 9), 'T-1', 'USD 30.00', 'vyra'); assert.strictEqual((await choosePlan(db.a, a1, 'plus', 'vyra')).tier, 'plus'); assert.strictEqual((await again('publish')).status, 200); assert.strictEqual(await shown(), 151)
    const less = await choosePlan(db.a, a1, 'essential', 'vyra'); assert.deepStrictEqual([less.tier, less.nextTier, less.nextFrom], ['plus', 'essential', addShopDays(today, 10)]); assert.deepStrictEqual((await mine()).websites[a1].next, { tier: 'Essential', from: addShopDays(today, 10) })
    const lines = await db.a.servicePlanChange.count(); await choosePlan(db.a, a1, 'essential', 'vyra'); assert.strictEqual(await db.a.servicePlanChange.count(), lines); assert.strictEqual((await choosePlan(db.a, a1, 'plus', 'vyra')).nextTier, null)
    // Its day came with too many products: all stay on show.
    await db.a.servicePlan.update({ where: { service: a1 }, data: { nextTier: 'essential', nextFrom: shopDayDate(today) } }); assert.deepStrictEqual((await mine()).websites[a1].products, { used: 151, limit: 150 }); assert.strictEqual((await call(A1.host, '/p/fill-0')).status, 200)
    assert.deepStrictEqual(JSON.parse((await asOwner(B, PLAN, 'GET')).text).use.people, null)
  } finally {
    await db.a.servicePlan.deleteMany(); await db.a.website.update({ where: { id: 'a1' }, data: { design: was.design } })
    const mineToo = { OR: [{ itemNumber: { startsWith: 'FILL-' } }, { productName: { startsWith: 'Last place' } }, { productName: { in: ['Kept for later', 'On the other'] } }] }
    await db.a.stockMovement.deleteMany({ where: { product: mineToo } }); await db.a.product.deleteMany({ where: mineToo })
  }
})
test('a private website: only its owner sees it, it opens when nothing is missing, and the free trial starts that day', async () => {
  const OPEN = `${SITES}/a2/open`, today = planDay()
  const was = await db.a.website.findUniqueOrThrow({ where: { id: 'a2' } }), slug = (await db.a.websiteOffer.findFirstOrThrow({ where: { websiteId: 'a2', live: true }, include: { product: true } })).product.slug
  const state = async () => JSON.parse((await asOwner(A, OPEN, 'GET')).text), open = () => asOwner(A, OPEN, 'POST', { action: 'open' })
  const journal = await db.a.servicePlanChange.count()
  try {
    await db.a.website.update({ where: { id: 'a2' }, data: { openedAt: null, openedBy: null } }); await db.a.servicePlan.deleteMany()
    // Nobody finds it: no page, list, picture or map, and not through the back office's own address either.
    for (const p of ['/', `/p/${slug}`, '/api/public/products', '/sitemap.xml', '/terms', '/?look=made-up']) { const r = await call(A2.host, p); assert.ok([503, 303].includes(r.status), `${p} ${r.status}`); assert.doesNotMatch(r.text, /Nova X|USB-C/); if (r.status === 503) { assert.match(r.text, /opens soon/); assert.match(String(r.headers['x-robots-tag']), /noindex/); assert.match(String(r.headers['cache-control']), /no-store/) } }
    assert.strictEqual((await call(A.adminHost, '/api/public/products')).status, 404); const out = await call(A.adminHost, '/site/shop'); assert.strictEqual(out.status, 303); assert.strictEqual(out.headers.location, `https://${A1.host}/shop`)
    assert.strictEqual((await call(A1.host, '/')).status, 200)
    const first = await state(); assert.deepStrictEqual([first.open, first.numberTested, first.terms, first.seen, first.plan], [false, false, false, false, 'none']); assert.ok(first.products > 0)
    const no = await open(); assert.strictEqual(no.status, 409); assert.strictEqual(JSON.parse(no.text).missing.length, 4)
    // The owner's private look; the link is only for this website, and it is written down that it was seen.
    const link = new URL(JSON.parse((await asOwner(A, `${SITES}/a2/look`, 'POST', {})).text).url); assert.strictEqual(link.host, A2.host)
    const go = await call(A2.host, link.pathname + link.search), mine = go.headers['set-cookie']![0].split(';')[0]; assert.strictEqual(go.status, 303)
    const page = await call(A2.host, '/', { cookie: mine }); assert.strictEqual(page.status, 200); assert.match(page.text, /It is not open yet/); assert.strictEqual((await call(A2.host, '/api/public/products', { cookie: mine })).status, 200); assert.strictEqual((await call(A2.host, '/')).status, 503)
    const other = new URL(JSON.parse((await asOwner(A, `${SITES}/a1/look`, 'POST', {})).text).url), wrong = await call(A1.host, other.pathname + other.search); assert.strictEqual((await call(A2.host, '/', { cookie: wrong.headers['set-cookie']![0].split(';')[0] })).status, 503)
    assert.strictEqual((await state()).seen, true)
    // The number that was tested, and no other.
    assert.strictEqual((await asOwner(A, OPEN, 'POST', { action: 'arrived', number: '+263770000000' })).status, 409); assert.strictEqual(JSON.parse((await asOwner(A, OPEN, 'POST', { action: 'arrived', number: first.number })).text).numberTested, true)
    assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { whatsappNumber: '+263771112223' })).status, 200); assert.strictEqual((await state()).numberTested, false); await asOwner(A, OPEN, 'POST', { action: 'arrived', number: '+263771112223' })
    const words = 'Pay with EcoCash.\nExchange <b>within</b> 7 days.'; assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { terms: 'x'.repeat(2001) })).status, 400); assert.strictEqual((await asOwner(A, `${SITES}/a2`, 'PATCH', { terms: words })).status, 200)
    assert.strictEqual((await call(B.adminHost, OPEN, { cookie: cookie.b, json: { action: 'open' } })).status, 404); assert.strictEqual((await call(A.adminHost, OPEN, { json: { action: 'open' } })).status, 401)
    const m = await helper('MANAGER', 'opener', '0775550040'); assert.strictEqual((await call(A.adminHost, OPEN, { cookie: m.cookie })).status, 200); assert.strictEqual((await call(A.adminHost, OPEN, { cookie: m.cookie, json: { action: 'open' } })).status, 403)
    // This business had its free trial before, so it needs a plan; then it opens once, however often it is asked.
    assert.match((await open()).text, /needs a plan/); assert.strictEqual(await db.a.servicePlanChange.count(), journal, 'being private uses no day')
    await pay(db.a, 'website:a2', addShopDays(today, 30), 'OPEN-1', 'USD 15.00', 'vyra'); assert.strictEqual((await call(A2.host, '/')).status, 503, 'paid, and still private')
    // ZP-1667: the owner's own yes to the words and the price of today, and nobody else's.
    assert.match((await open()).text, /Read what you agree to/)
    const deal = (await state()).agreement as { version: string; price: string }; assert.strictEqual(deal.price, 'The price you agreed with Vyra.')
    const yes = (o: object, who?: string) => call(A.adminHost, OPEN, { cookie: who ?? cookie.a, json: { action: 'agree', ...deal, ...o } })
    assert.strictEqual((await yes({}, m.cookie)).status, 403); assert.strictEqual((await yes({ price: 'Free' })).status, 409)
    assert.strictEqual(JSON.parse((await yes({})).text).agreed, true); await yes({})
    assert.deepStrictEqual((await db.a.serviceAgreement.findMany({ where: { service: 'website:a2' } })).map((r) => [r.version, r.price]), [[deal.version, deal.price]])
    const all = await Promise.all([open(), open(), open()]); assert.deepStrictEqual(all.map((r) => r.status), [200, 200, 200], all.map((r) => r.text).join('\n')); assert.strictEqual(JSON.parse(all[0].text).open, true)
    assert.deepStrictEqual((await db.a.servicePlanChange.findMany({ orderBy: { id: 'asc' }, skip: journal })).map((c) => c.kind), ['PAID', 'OPENED'])
    assert.strictEqual((await call(A2.host, '/')).status, 200); assert.strictEqual((await call(A.adminHost, '/api/public/products')).status, 200)
    const terms = await call(A2.host, '/terms'); assert.strictEqual(terms.status, 200); assert.match(terms.text, /Pay with EcoCash/); assert.match(terms.text, /&lt;b&gt;within/); assert.match((await call(A2.host, '/')).text, /Paying and exchanges/); assert.strictEqual((await call(A1.host, '/terms')).status, 404); assert.strictEqual((await call(B.shopHost, '/terms')).status, 404)
    // The other business never had a trial: its 14 days start on the day it opens, with at most 20 products.
    const b = `${SITES}/b1/open`, openB = () => asOwner(B, b, 'POST', { action: 'open' }), number = JSON.parse((await asOwner(B, b, 'GET')).text).number
    await db.b.website.update({ where: { id: 'b1' }, data: { openedAt: null, seenAt: new Date(), terms: 'Cash.', testedNumber: number } }); assert.strictEqual((await call(B.shopHost, '/')).status, 503)
    const category = (await db.b.category.findFirstOrThrow({ where: { published: true } })).id
    await db.b.product.createMany({ data: Array.from({ length: 21 }, (_, i) => ({ itemNumber: `TRY-${i}`, productName: 'Try', slug: `try-${i}`, published: true, publishedAt: new Date(), categoryId: category })) })
    assert.match((await openB()).text, /up to 20 products/); await db.b.product.deleteMany({ where: { itemNumber: { startsWith: 'TRY-' } } })
    assert.strictEqual(JSON.parse((await asOwner(B, b, 'GET')).text).plan, 'trial'); const offer = JSON.parse((await asOwner(B, b, 'GET')).text).agreement; assert.match(offer.price, /^Free for 14 days/); assert.strictEqual((await openB()).status, 409); await asOwner(B, b, 'POST', { action: 'agree', version: offer.version, price: offer.price }); const opened = await openB(); assert.strictEqual(opened.status, 200, opened.text)
    const plan = await db.b.servicePlan.findUniqueOrThrow({ where: { service: 'website:b1' } }); assert.deepStrictEqual([plan.trial, plan.paidUntil], [true, shopDayDate(addShopDays(today, 13))]); assert.deepStrictEqual((await db.b.servicePlanChange.findMany({ where: { service: 'website:b1' }, orderBy: { id: 'desc' }, take: 2 })).map((c) => c.kind), ['OPENED', 'TRIAL'])
    assert.strictEqual((await call(B.shopHost, '/')).status, 200)
  } finally {
    await db.b.product.deleteMany({ where: { itemNumber: { startsWith: 'TRY-' } } }); await db.a.servicePlan.deleteMany(); await db.b.servicePlan.deleteMany(); await db.b.website.updateMany({ data: { openedAt: new Date(), terms: '' } })
    await db.a.website.updateMany({ data: { openedAt: new Date() } }); await db.a.website.update({ where: { id: 'a2' }, data: { whatsappNumber: was.whatsappNumber, terms: '' } })
  }
})
test('a website has its own address, hours and story; the other website keeps the shop\u2019s', async () => {
  const OWN = `${SITES}/a2/own`, was = await db.a.siteSettings.findUniqueOrThrow({ where: { id: 1 } })
  const week = (open: string) => Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, d === 'sun' ? { closed: true } : { closed: false, open, close: '17:00' }]))
  const visit = { address: 'Shop 9, Tech Mall', openingHours: week('10:15'), holidayNote: null, mapUrl: null, latitude: null, longitude: null, paymentMethods: null }
  const save = (body: unknown) => asOwner(A, OWN, 'PATCH', body as object), page = async (host: string, p: string) => { const r = await call(host, p); return { status: r.status, text: r.text } }
  try {
    assert.strictEqual((await asOwner(A, '/api/website/settings', 'PUT', { address: 'Shop 1, Main Road', openingHours: week('08:30'), aboutHeadline: 'The first shop', aboutStory: 'Clothes since 2019.', email: 'main@example.com' })).status, 200)
    for (const host of [A1.host, A2.host]) { assert.match((await page(host, '/visit')).text, /Main Road/); assert.match((await page(host, '/about')).text, /since 2019/) }
    const first = JSON.parse((await asOwner(A, OWN, 'GET')).text); assert.deepStrictEqual(first.site.own, {}); assert.strictEqual(first.shop.address, 'Shop 1, Main Road'); assert.ok(first.shop.enquiryTemplate.startsWith(`Hi ${first.site.name},`), 'the ready-made words use the name of this website')
    // Half a group and another business's picture are refused; then it shows at once, whole.
    assert.strictEqual((await save({ visit: { address: 'x' } })).status, 400)
    assert.strictEqual((await save({ story: { aboutHeadline: 'x', aboutStory: 'x', aboutImageKey: `products/${'0'.repeat(8)}-0000-4000-8000-000000000000.webp` } })).status, 400)
    const kept = await Promise.all([save({ visit }), save({ story: { aboutHeadline: 'Phones', aboutStory: 'We <b>test</b> each phone.', aboutImageKey: null } }), save({ contact: { phone: '+263 77 555 0099', email: null } })]); assert.deepStrictEqual(kept.map((r) => r.status), [200, 200, 200], kept.map((r) => r.text).join('\n'))
    assert.deepStrictEqual(Object.keys((await db.a.website.findUniqueOrThrow({ where: { id: 'a2' } })).ownDetails as object).sort(), ['contact', 'story', 'visit'], 'three saves at once lose nothing')
    const mine = await page(A2.host, '/visit'); assert.match(mine.text, /Tech Mall/); assert.doesNotMatch(mine.text, /Main Road|08:30|main@example/); assert.match(mine.text, /10:15/); assert.match(mine.text, /555 ?0099/)
    const about = await page(A2.host, '/about'); assert.match(about.text, /&lt;b&gt;test/); assert.doesNotMatch(about.text, /since 2019/)
    const other = await page(A1.host, '/visit'); assert.match(other.text, /Main Road/); assert.doesNotMatch(other.text, /Tech Mall|10:15|555 ?0099/)
    // Not for helpers, strangers or another business.
    assert.strictEqual((await call(A.adminHost, OWN)).status, 401); assert.strictEqual((await call(B.adminHost, OWN, { cookie: cookie.b })).status, 404)
    // An empty address is no address, not the shop's; null gives a group back.
    assert.strictEqual((await save({ visit: { ...visit, address: '', openingHours: null } })).status, 200); assert.doesNotMatch((await page(A2.host, '/visit')).text, /Main Road|Tech Mall/)
    assert.strictEqual((await save({ visit: null, story: null, contact: null })).status, 200); assert.match((await page(A2.host, '/visit')).text, /Main Road/); assert.match((await page(A2.host, '/about')).text, /since 2019/)
    assert.strictEqual((await asOwner(B, `${SITES}/b1/own`, 'PATCH', { contact: { phone: null, email: null } })).status, 400, 'an only website uses Site settings')
  } finally {
    await db.a.website.updateMany({ data: { ownDetails: {} } })
    await asOwner(A, '/api/website/settings', 'PUT', { address: was.address, openingHours: was.openingHours, aboutHeadline: was.aboutHeadline, aboutStory: was.aboutStory, email: was.email })
  }
})
test('visits count for the website they were on, and for no other', async () => {
  const read = async () => { const w = JSON.parse((await asOwner(A, '/api/business/plan', 'GET')).text).use.websites; return [w['website:a1'].visits.used, w['website:a2'].visits.used] as number[] }
  await choosePlan(db.a, 'website:a1', 'essential', 'vyra'); await choosePlan(db.a, 'website:a2', 'essential', 'vyra')
  try {
    const was = await read(), visit = async (host: string, n: number) => {
      const r = await call(host, '/api/public/events', { json: { v: 1, visit: `10000000-0000-4000-8000-00000000000${n}`, events: [{ id: `20000000-0000-4000-8000-00000000000${n}`, type: 'visit_start', at: Date.now(), page: '/', props: { ref: 'direct', device: 'phone', vw: 360, vh: 780, landing: '/', returning: false } }] }, headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', 'accept-language': 'en' } }); assert.strictEqual(r.status, 204, r.text) }
    await visit(A2.host, 1); await visit(A2.host, 2); await visit(A1.host, 3)
    const now = await read(); assert.deepStrictEqual([now[0] - was[0], now[1] - was[1]], [1, 2])
  } finally { await db.a.servicePlan.deleteMany() }
})
test('people by plan: the websites\u2019 places together; one more is refused, and nobody is put out', async () => {
  const send = (body: object) => asOwner(A, TEAM, 'POST', body), invite = (n: number) => send({ action: 'invite', fullName: `Place ${n}`, phone: `07755502${String(n).padStart(2, '0')}`, role: 'VIEWER' })
  const now = await db.a.user.findMany({ where: { active: true, role: { not: 'OWNER' } } })
  try {
    await db.a.teamInvite.updateMany({ data: { withdrawnAt: new Date() } }); await db.a.user.updateMany({ where: { id: { in: now.slice(1).map((u) => u.id) } }, data: { active: false } })
    await choosePlan(db.a, 'website:a1', 'essential', 'vyra'); assert.strictEqual((await invite(1)).status, 200, 'one website without a plan: no limit')
    await choosePlan(db.a, 'website:a2', 'plus', 'vyra') // 1 + 3
    assert.deepStrictEqual((await Promise.all([2, 3, 4, 5].map(invite))).map((r) => r.status).sort(), [200, 200, 409, 409])
    const use = JSON.parse((await asOwner(A, '/api/business/plan', 'GET')).text).use; assert.deepStrictEqual([use.people, use.storageGb.limit, use.websites['website:a1'].visits.limit, use.websites['website:a2'].visits.limit], [{ used: 4, limit: 4 }, 20, 5000, 15000])
    // The same person again takes no second place; somebody let back needs one.
    const open = await db.a.teamInvite.findFirstOrThrow({ where: { usedAt: null, withdrawnAt: null } }); assert.strictEqual((await send({ action: 'invite', fullName: 'Same', phone: open.phone, role: 'VIEWER' })).status, 200)
    const back = await send({ action: 'let-back', userId: now[1].id }); assert.strictEqual(back.status, 409); assert.match(back.text, /4 people besides you/)
    await db.a.user.updateMany({ where: { id: { in: now.map((u) => u.id) } }, data: { active: true } }); assert.strictEqual((await call(A.adminHost, '/api/auth/login', { json: { username: 'helper', password: A.password } })).status, 200)
  } finally { await db.a.servicePlan.deleteMany(); await db.a.teamInvite.updateMany({ data: { withdrawnAt: new Date() } }); await db.a.user.updateMany({ where: { id: { in: now.map((u) => u.id) } }, data: { active: true } }) }
})
test('websites screen: 1,000 products come in pages, and search finds one', async () => {
  await db.a.product.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ itemNumber: `BULK-${String(i).padStart(4, '0')}`, productName: `Bulk piece ${i}` })) })
  const get = async (query: string) => { const t = Date.now(), r = await asOwner(A, `${SITES}/a1?${query}`); return { ...JSON.parse(r.text) as { products: { id: number; itemNumber: string }[]; total: number }, ms: Date.now() - t } }
  const seen = new Set<number>(), all = await db.a.product.count()
  let slowest = 0
  for (let page = 1; page <= 21; page++) { const r = await get(`page=${page}`); assert.strictEqual(r.total, all); assert.ok(r.products.length <= 50); r.products.forEach((p) => seen.add(p.id)); slowest = Math.max(slowest, r.ms) }
  assert.strictEqual(seen.size, all); assert.ok(slowest < 2000, `${slowest} ms`)
  assert.deepStrictEqual((await get('q=bulk-0777')).products.map((p) => p.itemNumber), ['BULK-0777'])
  assert.deepStrictEqual((await get('q=gift')).products.map((p) => p.itemNumber), ['SKU-003'])
  assert.deepStrictEqual((await get('showing=1')).products.map((p) => p.itemNumber), (await db.a.websiteOffer.findMany({ where: { websiteId: 'a1', live: true, product: { published: true } }, select: { product: { select: { itemNumber: true } } }, orderBy: { productId: 'desc' } })).map((o) => o.product.itemNumber))
})
test('saved shop pages still belong to the right shop after they refresh themselves (62 s)', async () => {
  await db.b.product.update({ where: { id: 3 }, data: { publicName: 'Jacaranda refreshed shirt' } })
  await new Promise((r) => setTimeout(r, 62_000))
  for (let i = 0; i < 3; i++) { await call(B.shopHost, '/api/public/products'); await call(A.shopHost, '/api/public/products'); await new Promise((r) => setTimeout(r, 500)) }
  const [a, b] = [(await call(A.shopHost, '/api/public/products')).text, (await call(B.shopHost, '/api/public/products')).text]
  only(a, A_ONLY, B_ONLY, 'A'); only(b, B_ONLY, A_ONLY, 'B')
  assert.match(b, /Jacaranda refreshed shirt/)
})

// ZP-1331: a website shows a product only as its owner approved it for that website.
/** What the owner's list shows for one product of one website: the value a yes must carry. */
const looked = async (site: string, id: number, b: typeof A = A) => { for (const which of ['?waiting=1', '']) { const seen = (JSON.parse((await asOwner(b, `${SITES}/${site}${which}`)).text).products as { id: number; seen: string }[] | undefined)?.find((x) => x.id === id)?.seen; if (seen) return seen } return 'f'.repeat(20) }
test('approval: a change nobody approved takes the product off both websites, out of lists, search, links and photos; stock stays', async () => {
  const photo = await upload(A, '#7711aa')
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Approval dress', priceUsd: 40, websiteIds: ['a1', 'a2'], description: 'Cotton, lined.' })))
  const slug = (await db.a.product.findUniqueOrThrow({ where: { id } })).slug!, file = photo.split('/').pop()!
  const seen = async (host: string) => [(await call(host, `/p/${slug}`)).status, (await shopItems(host)).some((x) => x.slug === slug), host === A2.host ? /Approval dress/.test((await call(host, '/search?q=Approval')).text) : 'no search page in this design', (await call(host, `/api/images/public/${file}`)).status]
  const NS = 'no search page in this design'
  // The test changes the database behind the program's back, so it has the pages read again: two values, so that one of them is a change.
  const refresh = async () => { for (const fewLeftThreshold of [4, 2]) assert.strictEqual((await call(A.adminHost, '/api/website/settings', { method: 'PUT', cookie: cookie.a, json: { fewLeftThreshold } })).status, 200) }
  assert.deepStrictEqual([await seen(A1.host), await seen(A2.host)], [[200, true, NS, 200], [200, true, true, 200]])
  const first = JSON.parse((await asOwner(A, `${SITES}/a1/products/${id}`)).text).events as { id: number; kind: string; by: string; priceUsd: number }[]
  assert.deepStrictEqual(first.map((e) => [e.kind, e.by, e.priceUsd]), [['APPROVED', 'owner', 40]])
  assert.deepStrictEqual((await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: id, websiteId: 'a1' } })).shown, { title: 'Approval dress', priceUsd: 40, imageKeys: [photo], facts: { publicDescription: 'Cotton, lined.', sizes: null, colours: null, fitNote: null, fabric: null, care: null, specs: null, sizeChart: null, categoryId: (await db.a.product.findUniqueOrThrow({ where: { id } })).categoryId, listingType: 'IN_STOCK', preorderShipFrom: null, preorderShipTo: null } })
  // Selling changes the stock, not what was approved: it stays on show.
  await db.a.product.update({ where: { id }, data: { currentQuantity: 1, sellingPriceUsd: 41, unitCostUsd: 3, featured: true, updatedBy: 'till' } })
  assert.deepStrictEqual((await db.a.websiteOffer.findMany({ where: { productId: id } })).map((o) => [o.live, o.needsApproval]), [[true, false], [true, false]])
  // Somebody who is not the owner or a manager changes the description: by whatever way it reaches the database.
  await db.a.product.update({ where: { id }, data: { publicDescription: 'Polyester.', updatedBy: 'a helper' } })
  await refresh()
  assert.deepStrictEqual([await seen(A1.host), await seen(A2.host)], [[404, false, NS, 404], [404, false, false, 404]])
  assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 1)
  // The owner's first screen says so, for each website; the other business hears nothing.
  const told = async (b: typeof A) => (JSON.parse((await asOwner(b, '/api/business/plan')).text) as { websites: { service: string; toApprove: number }[] }).websites.map((w) => [w.service, w.toApprove])
  assert.deepStrictEqual(await told(A), [['website:a1', 1], ['website:a2', 1]]); assert.ok((await told(B)).every(([, n]) => n === 0))
  const list = JSON.parse((await asOwner(A, `${SITES}/a1?waiting=1`)).text) as { waiting: number; total: number; products: { id: number; seen: string; waiting?: { words: string; by: string; now: string[] }; offer: { live: boolean; needsApproval: boolean } }[] }
  assert.deepStrictEqual(list.products[0].waiting!.now, ['Description now: Polyester.'])
  assert.deepStrictEqual([list.waiting, list.total, list.products.map((x) => [x.id, x.waiting?.words, x.waiting?.by, x.offer.live, x.offer.needsApproval])], [1, 1, [[id, 'its description', 'a helper', false, true]]])
  // The other business neither sees nor changes any of it.
  assert.strictEqual((await asOwner(B, `${SITES}/a1/products/${id}`)).status, 404); assert.strictEqual((await asOwner(B, `${SITES}/a1/approve`, 'POST', { items: [{ id, seen: await looked('a1', id) }] })).status, 404)
  assert.strictEqual((await call(A.adminHost, `${SITES}/a1/approve`, { method: 'POST', json: { items: [{ id, seen: await looked('a1', id) }] } })).status, 401)
  // A yes without what was looked at is not taken.
  assert.strictEqual((await asOwner(A, `${SITES}/a1/approve`, 'POST', { ids: [id] })).status, 400); assert.strictEqual((await asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id }] })).status, 400)

  // A second product is waiting too, but its category was hidden meanwhile: a mixed batch says yes to one and why not to the other.
  const second = added(await asOwner(A, ADD, 'POST', fresh([await upload(A, '#aa7711')], { name: 'Approval shirt', priceUsd: 18, websiteIds: ['a1'], newCategory: 'Approval things', categoryId: null }))).id
  await db.a.product.update({ where: { id: second }, data: { sizes: 'S only', colours: 'red', updatedBy: 'a helper' } })
  await db.a.category.updateMany({ where: { name: 'Approval things' }, data: { published: false } })
  const batch = JSON.parse((await asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id, seen: await looked('a1', id) }, { id: second, seen: await looked('a1', second) }, { id: 999_999, seen: '0'.repeat(20) }] })).text).results as { id: number; ok: boolean; reason?: string }[]
  assert.deepStrictEqual(batch.map((x) => [x.id, x.ok]), [[id, true], [second, false], [999_999, false]]); assert.match(batch[1].reason!, /category, Approval things, is hidden/); assert.match(batch[2].reason!, /not on this website/)
  assert.deepStrictEqual((await db.a.websiteOfferEvent.findMany({ where: { productId: second }, orderBy: { id: 'asc' } })).map((e) => [e.kind, e.reason]), [['APPROVED', null], ['NEEDS_APPROVAL', 'sizes,colours']])
  // The yes was for one website. The other still waits.
  assert.deepStrictEqual([await seen(A1.host), await seen(A2.host)], [[200, true, NS, 200], [404, false, false, 404]])
  assert.match((await call(A1.host, `/p/${slug}`)).text, /Polyester\./)

  // The second website gets its own price with the yes; then the owner goes back to what was approved before.
  assert.strictEqual((await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', { ...offer({ title: 'Approval dress', priceUsd: 55, imageKeys: [photo] }), seen: await looked('a2', id) })).status, 200)
  assert.strictEqual((await shopItems(A2.host)).find((x) => x.slug === slug)!.priceUsd, 55)
  const events = JSON.parse((await asOwner(A, `${SITES}/a2/products/${id}`)).text).events as { id: number; kind: string; priceUsd: number; words: string; canGoBack: boolean }[]
  assert.deepStrictEqual(events.map((e) => [e.kind, e.priceUsd, e.canGoBack]), [['APPROVED', 55, true], ['NEEDS_APPROVAL', 40, false], ['APPROVED', 40, true]]); assert.match(events[1].words, /a helper changed its description/)
  assert.strictEqual((await asOwner(A, `${SITES}/a2/products/${id}`, 'POST', { eventId: events[1].id })).status, 404, 'only an approved state can be brought back')
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${id}`, 'POST', { eventId: events[2].id })).status, 404, 'and only on its own website')
  const back = await asOwner(A, `${SITES}/a2/products/${id}`, 'POST', { eventId: events[2].id }); assert.strictEqual(back.status, 200, back.text)
  assert.strictEqual((await shopItems(A2.host)).find((x) => x.slug === slug)!.priceUsd, 40)
  assert.strictEqual((await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: id, websiteId: 'a2' }, orderBy: { id: 'desc' } })).kind, 'ROLLED_BACK')

  // The owner changes the product in the back office: that is the yes, on both websites, and it is written down once for each.
  const count = () => db.a.websiteOfferEvent.count({ where: { productId: id } }), was = await count()
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id), { description: 'Polyester, lined.' }))).status, 200)
  assert.deepStrictEqual([await seen(A1.host), await seen(A2.host)], [[200, true, NS, 200], [200, true, true, 200]]); assert.match((await call(A2.host, `/p/${slug}`)).text, /Polyester, lined\./)
  assert.strictEqual(await count(), was + 2, JSON.stringify((await db.a.websiteOfferEvent.findMany({ where: { productId: id }, orderBy: { id: 'asc' } })).map((e) => [e.websiteId, e.kind, e.by, e.shown]))); assert.strictEqual(await db.a.websiteOfferEvent.count({ where: { productId: id, kind: 'NEEDS_APPROVAL' } }), 2)
  // Saving again with nothing changed writes nothing down.
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id)))).status, 200); assert.strictEqual(await count(), was + 2)

  // A change to what one website shows, by somebody who may not approve, is kept but waits. Taking a product off needs no yes.
  assert.deepStrictEqual(await recordOffer(db.a, 'a1', { productId: id, title: 'Approval dress', priceUsd: 1, imageKeys: [photo], live: true }, 'a helper', false), { live: false, needsApproval: true })
  await refresh(); assert.deepStrictEqual([(await seen(A1.host))[0], (await seen(A2.host))[0]], [404, 200])
  assert.deepStrictEqual(await recordOffer(db.a, 'a2', { productId: id, title: 'Approval dress', priceUsd: 40, imageKeys: [photo], live: true }, 'a helper', false), { live: true, needsApproval: false }, 'the same content is left alone')
  // The owner opens the product: the waiting website is still ticked, so saving puts it back as the product is, at the owner's price.
  const form = await opened(A, id); assert.deepStrictEqual(form.websiteIds, ['a1', 'a2'])
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', offer({ title: 'Approval dress', priceUsd: 40, imageKeys: [photo] }))).status, 409, 'not without what the owner looked at')
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', { ...offer({ title: 'Approval dress', priceUsd: 40, imageKeys: [photo] }), seen: await looked('a1', id) })).status, 200)
  // Taken off one website: the other keeps it, and the stock is as it was.
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', offer({ title: 'Approval dress', priceUsd: 40, imageKeys: [photo], live: false }))).status, 200)
  assert.deepStrictEqual([await seen(A1.host), await seen(A2.host)], [[404, false, NS, 404], [200, true, true, 200]])
  assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 1)
  assert.strictEqual((await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: id, websiteId: 'a1' }, orderBy: { id: 'desc' } })).kind, 'WITHDRAWN')
  assert.strictEqual(await db.b.websiteOfferEvent.count(), 0)
})

// ZP-981: colours are part of the product, like sizes: typed once, shown on every website that has it.
test('category checks: the owner says what a category must have; a product without it is not shown, on that website only, and is told why', async () => {
  const CATS = '/api/website/categories'
  const p1 = await upload(A, '#335577'), p2 = await upload(A, '#557733')
  // A category of its own, made with a first product that no website shows yet.
  const first = added(await asOwner(A, ADD, 'POST', fresh([p1], { name: 'Check coat', websiteIds: [], newCategory: 'Checked coats', categoryId: null }))).id
  const cat = (await db.a.category.findFirstOrThrow({ where: { name: 'Checked coats' } })).id
  await db.a.category.update({ where: { id: cat }, data: { published: true } })
  // Only known checks; only this business's owner.
  assert.strictEqual((await asOwner(A, `${CATS}/${cat}`, 'PATCH', { mustHave: ['stock'] })).status, 400)
  assert.strictEqual((await call(A.adminHost, `${CATS}/${cat}`, { method: 'PATCH', json: { mustHave: ['sizes'] } })).status, 401)
  const set = await asOwner(A, `${CATS}/${cat}`, 'PATCH', { mustHave: ['twoPhotos', 'sizes', 'price'] }); assert.strictEqual(set.status, 200, set.text)
  assert.deepStrictEqual(JSON.parse(set.text).mustHave, ['sizes', 'price', 'twoPhotos']); assert.deepStrictEqual((await db.a.category.findUniqueOrThrow({ where: { id: cat } })).mustHave, ['sizes', 'price', 'twoPhotos'])
  // The product may be kept unfinished, but no website takes it: the answer says what is missing, and nothing is on show.
  const no = await asOwner(A, `${SITES}/a1/products/${first}`, 'PUT', offer({ title: 'Check coat', priceUsd: 50, imageKeys: [p1] }))
  assert.strictEqual(no.status, 409); assert.strictEqual(JSON.parse(no.text).error, 'Checked coats must have sizes and at least two photos before a website shows them. Add them first.')
  assert.strictEqual(await db.a.websiteOffer.count({ where: { productId: first, live: true } }), 0)
  // A new product straight onto a website is refused the same way, and is not kept half-made.
  const before = await db.a.product.count()
  const refused = await asOwner(A, ADD, 'POST', fresh([p1, p2], { name: 'Check jacket', websiteIds: ['a1'], categoryId: cat, sizes: '' }))
  assert.ok(refused.status === 409 || refused.status === 400, refused.text); assert.match(refused.text, /Checked coats must have sizes before a website shows them/); assert.strictEqual(await db.a.product.count(), before)
  // With sizes and two photos it goes on website 1. Website 2 wants to show it with "ask for the price": that website is not ready, the other stays.
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([p1, p2], { name: 'Check jacket', websiteIds: ['a1'], categoryId: cat, sizes: 'M, L' })))
  const live = async () => (await db.a.websiteOffer.findMany({ where: { productId: id, live: true }, orderBy: { websiteId: 'asc' } })).map((o) => o.websiteId)
  assert.deepStrictEqual(await live(), ['a1'])
  const ask = await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', offer({ title: 'Check jacket', priceUsd: null, imageKeys: [p1, p2] }))
  assert.strictEqual(ask.status, 409); assert.match(ask.text, /must have a price customers can see before a website shows them\. Add it first\./); assert.deepStrictEqual(await live(), ['a1'])
  assert.strictEqual((await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', offer({ title: 'Check jacket', priceUsd: 61, imageKeys: [p1, p2] }))).status, 200); assert.deepStrictEqual(await live(), ['a1', 'a2'])
  // A helper takes the sizes away: it comes off for approval, and the owner's yes is answered with the reason; the stock is as it was.
  await db.a.product.update({ where: { id }, data: { sizes: null, updatedBy: 'a helper' } })
  const yes = JSON.parse((await asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id, seen: await looked('a1', id) }] })).text) as { results: { id: number; ok: boolean; reason?: string }[] }
  assert.deepStrictEqual(yes.results.map((r) => [r.id, r.ok]), [[id, false]]); assert.match(yes.results[0].reason ?? "", /Checked coats must have sizes/); assert.deepStrictEqual(await live(), [])
  assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 4)
  // A new check does not take off what is already on show; it is asked the next time.
  await db.a.product.update({ where: { id }, data: { sizes: 'M, L', updatedBy: 'owner' } })
  for (const site of ['a1', 'a2']) assert.deepStrictEqual((JSON.parse((await asOwner(A, `${SITES}/${site}/approve`, 'POST', { items: [{ id, seen: await looked(site, id) }] })).text) as { results: { ok: boolean }[] }).results.map((r) => r.ok), [true], site)
  assert.strictEqual((await asOwner(A, `${CATS}/${cat}`, 'PATCH', { mustHave: ['sizes', 'price', 'twoPhotos', 'colours'] })).status, 200); assert.deepStrictEqual(await live(), ['a1', 'a2'])
  // Taking the checks away opens the way again for the first coat.
  assert.strictEqual((await asOwner(A, `${CATS}/${cat}`, 'PATCH', { mustHave: [] })).status, 200)
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${first}`, 'PUT', offer({ title: 'Check coat', priceUsd: 50, imageKeys: [p1] }))).status, 200)
  // The other business has no such checks and cannot set this one.
  assert.strictEqual(await db.b.category.count({ where: { NOT: { mustHave: { isEmpty: true } } } }), 0); assert.notStrictEqual((await asOwner(B, `${CATS}/${cat}`, 'PATCH', { mustHave: ['sizes'] })).status === 200 && (await db.a.category.findUniqueOrThrow({ where: { id: cat } })).mustHave.length > 0, true)
})

test('stock by size: the owner counts each size and colour, the product is their sum, customers learn only what is finished', async () => {
  const photo = await upload(A, '#aa5577')
  const v = (size: string, colour: string, quantity: number) => ({ size, colour, quantity })
  // One count is missing: refused under the counts, and nothing is kept.
  const before = await db.a.product.count()
  const missing = await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Count shirt', sizes: 'S, M', colours: 'Red, Navy', variants: [v('S', 'Red', 1)], websiteIds: ['a1', 'a2'] }))
  assert.strictEqual(missing.status, 400); assert.match(JSON.parse(missing.text).fieldErrors.variants, /Say how many you have of S · Navy and 2 more/); assert.strictEqual(await db.a.product.count(), before)
  // The typed quantity (4, from the form) gives way to the sum of the counts.
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Count shirt', sizes: 'S, M', colours: 'Red, Navy', variants: [v('S', 'Red', 0), v('S', 'Navy', 2), v('M', 'Red', 0), v('M', 'Navy', 0)], websiteIds: ['a1', 'a2'] })))
  const row = async () => db.a.product.findUniqueOrThrow({ where: { id }, select: { currentQuantity: true, slug: true, variants: { orderBy: { id: 'asc' }, select: { size: true, colour: true, quantity: true } } } })
  assert.deepStrictEqual([(await row()).currentQuantity, (await row()).variants.map((x) => `${x.size}/${x.colour}:${x.quantity}`)], [2, ['S/Red:0', 'S/Navy:2', 'M/Red:0', 'M/Navy:0']])
  const opened1 = await opened(A, id) as unknown as { quantity: number; variants: { size: string; quantity: number }[] }; assert.deepStrictEqual([opened1.quantity, opened1.variants.length], [2, 4])
  // Customers, on both websites: M is finished, Red is finished, and no number of pieces is told anywhere.
  const slug = (await row()).slug!, manifest = JSON.parse(await readFile(path.join(__dirname, '..', '..', '.next', 'server', 'server-reference-manifest.json'), 'utf8')) as { node: Record<string, { exportedName?: string }> }
  const action = Object.entries(manifest.node).find(([, x]) => x.exportedName === 'loadSheetExtrasAction')?.[0]; assert.ok(action)
  const sheet = async (host: string) => (await call(host, `/p/${slug}`, { json: [slug], headers: { 'next-action': action! } })).text
  for (const host of [A1.host, A2.host]) { const t = await sheet(host); assert.match(t, /"sizesOut":\["M"\]/, host); assert.match(t, /"coloursOut":\["Red"\]/, host); assert.doesNotMatch(t, /"variants"|"quantity"/, host) }
  assert.doesNotMatch((await call(A2.host, `/p/${slug}`)).text, /"variants"|"quantity":/)
  // New counts: the stock follows through one ordinary correction, and S in Red alone stays finished.
  const moves = () => db.a.stockMovement.count({ where: { productId: id } }), was = await moves()
  const form = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...form, variants: [v('S', 'Red', 0), v('S', 'Navy', 2), v('M', 'Red', 3), v('M', 'Navy', 1)] })).status, 200)
  assert.deepStrictEqual([(await row()).currentQuantity, await moves()], [6, was + 1])
  const t = await sheet(A1.host); assert.match(t, /"pairsOut":\[\["S","Red"\]\]/); assert.doesNotMatch(t, /sizesOut|coloursOut/)
  assert.strictEqual(await db.a.websiteOffer.count({ where: { productId: id, live: true } }), 2, 'counting is not a change of what was approved')
  // The database refuses a count below 0, whoever writes it.
  await assert.rejects(db.a.productVariant.updateMany({ where: { productId: id, size: 'S', colour: 'Navy' }, data: { quantity: -1 } }))
  // A form from before this change sends no counts: they stay. When it changes the sizes, the counts no longer fit: the product is one number again, with its stock as it was.
  const { variants: _v, ...old } = formOf(await opened(A, id)) as Record<string, unknown>; void _v
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', old)).status, 200); assert.strictEqual((await row()).variants.length, 4)
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...old, sizes: 'S, M, L' })).status, 200); assert.deepStrictEqual([(await row()).variants.length, (await row()).currentQuantity], [0, 6])
  // Counting again, then stopping: "counted as one number" keeps the stock.
  const again = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...again, sizes: 'S', colours: '', variants: [v('S', '', 5)] })).status, 200); assert.deepStrictEqual([(await row()).variants.length, (await row()).currentQuantity], [1, 5])
  const last = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...last, variants: [] })).status, 200); assert.deepStrictEqual([(await row()).variants.length, (await row()).currentQuantity], [0, 5])
  // The other business: no counts, and it cannot read these.
  assert.strictEqual(await db.b.productVariant.count(), 0); assert.doesNotMatch(await sheet(B.shopHost), /Count shirt|pairsOut/)
})

test('price by size: a size may cost more or less, on the own price of each website; it is part of what is approved', async () => {
  const photo = await upload(A, '#5577aa')
  const v = (size: string, quantity: number | null, priceDiffUsd = 0) => ({ size, colour: '', quantity, priceDiffUsd })
  // Refused with the reason: no price to add to, and a size that would cost nothing.
  const hidden = await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Price shirt', sizes: 'S, XL', priceUsd: null, hidePrice: true, variants: [v('S', null), v('XL', null, 5)] }))
  assert.strictEqual(hidden.status, 400); assert.match(JSON.parse(hidden.text).fieldErrors.variants, /Give the product a price customers can see first/)
  const free = await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Price shirt', sizes: 'S, XL', priceUsd: 25, variants: [v('S', null, -25), v('XL', null, 5)] }))
  assert.strictEqual(free.status, 400); assert.match(JSON.parse(free.text).fieldErrors.variants, /^S would cost nothing or less/)
  // XL costs 5 more. Nothing is counted, so the typed quantity (4) stays.
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Price shirt', sizes: 'S, XL', priceUsd: 25, variants: [v('S', null), v('XL', null, 5)], websiteIds: ['a1', 'a2'] })))
  const rows = async () => (await db.a.productVariant.findMany({ where: { productId: id }, orderBy: { id: 'asc' } })).map((r) => `${r.size}:${r.quantity}:${Number(r.priceDiffUsd)}`)
  assert.deepStrictEqual([await rows(), (await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity], [['S:null:0', 'XL:null:5'], 4])
  const slug = (await db.a.product.findUniqueOrThrow({ where: { id } })).slug!, manifest = JSON.parse(await readFile(path.join(__dirname, '..', '..', '.next', 'server', 'server-reference-manifest.json'), 'utf8')) as { node: Record<string, { exportedName?: string }> }
  const action = Object.entries(manifest.node).find(([, x]) => x.exportedName === 'loadSheetExtrasAction')?.[0]; assert.ok(action)
  const sheet = async (host: string) => (await call(host, `/p/${slug}`, { json: [slug], headers: { 'next-action': action! } })).text
  assert.match(await sheet(A1.host), /"priced":\{"priceUsd":25,"priceDiffs":\[\["XL","",5\]\]\}/)
  // Website 2 has its own price for the shirt: it adds the same 5.
  assert.strictEqual((await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', { ...offer({ title: 'Price shirt', priceUsd: 30, imageKeys: [photo] }), seen: await looked('a2', id) })).status, 200)
  assert.match(await sheet(A2.host), /"priced":\{"priceUsd":30,"priceDiffs":\[\["XL","",5\]\]\}/); assert.match(await sheet(A1.host), /"priceUsd":25/)
  // The owner's yes covers it.
  const lastShown = async (site: string) => (await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: id, websiteId: site }, orderBy: { id: 'desc' } }))
  assert.deepStrictEqual(((await lastShown('a1')).shown as { facts: { pricesBySize?: unknown } }).facts.pricesBySize, [['XL', '', 5]])
  const live = async () => (await db.a.websiteOffer.findMany({ where: { productId: id, live: true }, orderBy: { websiteId: 'asc' } })).map((o) => o.websiteId)
  // A count changed behind the program's back is stock, not approved content: it stays on show.
  await db.a.productVariant.updateMany({ where: { productId: id, size: 'S' }, data: { quantity: 3 } }); assert.deepStrictEqual(await live(), ['a1', 'a2'])
  await db.a.productVariant.updateMany({ where: { productId: id, size: 'S' }, data: { quantity: null } })
  // A price changed by anybody but the owner or a manager, by whatever way it reaches the database: off both websites, with the reason.
  await db.a.product.update({ where: { id }, data: { updatedBy: 'a helper' } })
  await db.a.productVariant.updateMany({ where: { productId: id, size: 'XL' }, data: { priceDiffUsd: 9 } })
  assert.deepStrictEqual(await live(), []); assert.deepStrictEqual([(await lastShown('a1')).kind, (await lastShown('a1')).reason, (await lastShown('a1')).by], ['NEEDS_APPROVAL', 'prices', 'a helper'])
  const waiting = JSON.parse((await asOwner(A, `${SITES}/a1?waiting=1`)).text) as { products: { id: number; waiting?: { words: string; by: string } }[] }
  assert.deepStrictEqual(waiting.products.filter((x) => x.id === id).map((x) => [x.waiting?.words, x.waiting?.by]), [['what a size or colour costs', 'a helper']])
  // The owner looks; the price changes again before the yes: that yes is not taken. A yes for what is there now is.
  const old = await looked('a1', id)
  await db.a.productVariant.updateMany({ where: { productId: id, size: 'XL' }, data: { priceDiffUsd: 7 } })
  const stale = JSON.parse((await asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id, seen: old }] })).text) as { results: { ok: boolean; stale?: boolean }[] }
  assert.deepStrictEqual(stale.results.map((r) => [r.ok, r.stale]), [[false, true]]); assert.deepStrictEqual(await live(), [])
  for (const site of ['a1', 'a2']) assert.deepStrictEqual((JSON.parse((await asOwner(A, `${SITES}/${site}/approve`, 'POST', { items: [{ id, seen: await looked(site, id) }] })).text) as { results: { ok: boolean }[] }).results.map((r) => r.ok), [true], site)
  assert.deepStrictEqual(await live(), ['a1', 'a2']); assert.deepStrictEqual(((await lastShown('a2')).shown as { facts: { pricesBySize?: unknown } }).facts.pricesBySize, [['XL', '', 7]])
  // The owner changes it on the form: it stays on show, and the record says what is shown now. Saving again with no change records nothing new.
  const form = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...form, variants: [v('S', null, -2.5), v('XL', null, 6)] })).status, 200)
  assert.deepStrictEqual([await live(), await rows(), (await lastShown('a1')).kind], [['a1', 'a2'], ['S:null:-2.5', 'XL:null:6'], 'APPROVED'])
  const events = () => db.a.websiteOfferEvent.count({ where: { productId: id } }), n = await events()
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', formOf(await opened(A, id)))).status, 200); assert.strictEqual(await events(), n)
  // One price again: the rows go, and with them the differences.
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...(formOf(await opened(A, id)) as object), variants: [] })).status, 200); assert.deepStrictEqual(await rows(), [])
  assert.doesNotMatch(await sheet(A1.host), /"priced"/)
  // The other business: none of it.
  assert.strictEqual(await db.b.productVariant.count(), 0); assert.doesNotMatch(await sheet(B.shopHost), /Price shirt|priced/)
})

test('finished sizes: the owner marks them, customers get them marked, approval and stock stay, the other business has none', async () => {
  const photo = await upload(A, '#7755aa')
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Finish shirt', sizes: 'S, M, L', colours: 'Black, Navy', sizesOut: ['M', 'XXL'], coloursOut: 'navy', quantity: 6, websiteIds: ['a1', 'a2'] })))
  const row = async () => db.a.product.findUniqueOrThrow({ where: { id }, select: { sizes: true, sizesOut: true, coloursOut: true, slug: true, currentQuantity: true } })
  // Only what the product has, in its own spelling.
  assert.deepStrictEqual([(await row()).sizesOut, (await row()).coloursOut], ['M', 'Navy'])
  const p = await opened(A, id) as unknown as { sizesOut: string[]; coloursOut: string[] }; assert.deepStrictEqual([p.sizesOut, p.coloursOut], [['M'], ['Navy']])
  const slug = (await row()).slug!, manifest = JSON.parse(await readFile(path.join(__dirname, '..', '..', '.next', 'server', 'server-reference-manifest.json'), 'utf8')) as { node: Record<string, { exportedName?: string }> }
  const action = Object.entries(manifest.node).find(([, v]) => v.exportedName === 'loadSheetExtrasAction')?.[0]; assert.ok(action)
  const sheet = async (host: string) => (await call(host, `/p/${slug}`, { json: [slug], headers: { 'next-action': action! } })).text
  assert.match(await sheet(A1.host), /"sizesOut":\["M"\]/); assert.match(await sheet(A1.host), /"coloursOut":\["Navy"\]/); assert.match((await call(A2.host, `/p/${slug}`)).text, /M, sold out/)
  // It is not a change of what was approved: both websites still show the product, and no stock moved.
  const live = () => db.a.websiteOffer.count({ where: { productId: id, live: true } }), moves = () => db.a.stockMovement.count({ where: { productId: id } }), was = await moves()
  const form = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...form, sizesOut: ['S', 'M'], coloursOut: [] })).status, 200)
  assert.deepStrictEqual([(await row()).sizesOut, (await row()).coloursOut, await live(), (await row()).currentQuantity, await moves()], ['S, M', null, 2, 6, was])
  assert.match(await sheet(A1.host), /"sizesOut":\["S","M"\]/); assert.doesNotMatch(await sheet(A1.host), /coloursOut/)
  // A form from before this change sends nothing about it: it stays. A size the owner takes away cannot stay finished.
  const { sizesOut: _a, coloursOut: _b, ...old } = form; void _a; void _b
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', old)).status, 200); assert.strictEqual((await row()).sizesOut, 'S, M')
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...old, sizes: 'M, L' })).status, 200); assert.strictEqual((await row()).sizesOut, 'M')
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...old, sizes: 'M, L', sizesOut: [3] })).status, 400)
  // The other business: nothing of it.
  assert.strictEqual(await db.b.product.count({ where: { OR: [{ sizesOut: { not: null } }, { productName: 'Finish shirt' }] } }), 0); assert.doesNotMatch(await sheet(B.shopHost), /sizesOut|Finish shirt/)
})

test('colours: the owner types them on the product form; an older phone that does not send them changes nothing', async () => {
  const photo = await upload(A, '#22aa66')
  const tooLong = await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Colour shirt', colours: 'x'.repeat(500) }))
  assert.strictEqual(tooLong.status, 400); assert.ok(JSON.parse(tooLong.text).fieldErrors.colours, tooLong.text)
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Colour shirt', sizes: 'S, M', colours: 'Black, Navy', websiteIds: ['a1', 'a2'] })))
  const row = async () => db.a.product.findUniqueOrThrow({ where: { id }, select: { colours: true, sizes: true, slug: true } })
  assert.deepStrictEqual([(await row()).colours, (await row()).sizes], ['Black, Navy', 'S, M'])
  const p = await opened(A, id); assert.strictEqual((p as unknown as { colours: string }).colours, 'Black, Navy')
  // The second design writes them on the product's page; the first gives them to the sheet a customer opens.
  const slug = (await row()).slug!, manifest = JSON.parse(await readFile(path.join(__dirname, '..', '..', '.next', 'server', 'server-reference-manifest.json'), 'utf8')) as { node: Record<string, { exportedName?: string }> }
  const action = Object.entries(manifest.node).find(([, v]) => v.exportedName === 'loadSheetExtrasAction')?.[0]; assert.ok(action, 'the sheet action is in the build')
  const sheet = async (host: string) => (await call(host, `/p/${slug}`, { json: [slug], headers: { 'next-action': action! } })).text
  assert.match((await call(A2.host, `/p/${slug}`)).text, /Navy/); assert.match(await sheet(A1.host), /"colours":\["Black","Navy"\]/); assert.match(await sheet(A1.host), /"sizes":\["S","M"\]/)
  // While Navy is there: the other business has nothing of it, in its database, on its pages or through its sheet.
  assert.strictEqual(await db.b.product.count({ where: { OR: [{ colours: { contains: 'Navy' } }, { productName: 'Colour shirt' }] } }), 0)
  for (const host of [B.shopHost, B.adminHost]) { assert.notStrictEqual((await call(host, `/p/${slug}`)).status, 200, host); assert.doesNotMatch(await sheet(host), /Navy|Colour shirt/, host) }
  assert.ok(!(await shopItems(B.shopHost)).some((x) => x.name === 'Colour shirt')); assert.strictEqual((await asOwner(B, `${EDIT}/${id}`)).status === 200 ? JSON.parse((await asOwner(B, `${EDIT}/${id}`)).text).product.name === 'Colour shirt' : false, false, 'the other owner cannot open it')
  // A form that was open before this change sends no colours: they stay.
  const { colours: _gone, ...old } = formOf(p) as Record<string, unknown>; void _gone
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', old)).status, 200); assert.strictEqual((await row()).colours, 'Black, Navy')
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...old, colours: 'Black, Navy, Olive' })).status, 200); assert.strictEqual((await row()).colours, 'Black, Navy, Olive')
  assert.match((await call(A2.host, `/p/${(await row()).slug}`)).text, /Olive/)
  assert.strictEqual((await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...old, colours: '' })).status, 200); assert.strictEqual((await row()).colours, null)
  // The other business never sees them.
  assert.strictEqual(await db.b.product.count({ where: { colours: { contains: 'Navy' } } }), 0)
})

// ZP-1331, review of 31 Dec 2026: a yes given for $40 with photo A must not put $65 with photo B on show.
test('approval: a yes counts only for exactly what was looked at; what changed since is told, the rest goes on', async () => {
  const STALE = 'This changed after you looked at it. Look at it again, then say yes.'
  const [a, b, c] = [await upload(A, '#104060'), await upload(A, '#604010'), await upload(A, '#106040')]
  const make = async (name: string) => { const { id } = added(await asOwner(A, ADD, 'POST', fresh([a], { name, priceUsd: 40, quantity: 7, websiteIds: ['a1', 'a2'], description: 'Cotton.' }))); await db.a.product.update({ where: { id }, data: { publicDescription: 'Linen.', updatedBy: 'a helper' } }); return id }
  const row = (site: string, id: number) => db.a.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: site, productId: id } } })
  const state = async (site: string, id: number) => { const o = await row(site, id); return [o.live, o.needsApproval, Number(o.priceUsd), o.imageKeys.join()] }
  const yes = async (items: { id: number; seen: string }[], site = 'a1') => { const r = await asOwner(A, `${SITES}/${site}/approve`, 'POST', { items }); assert.strictEqual(r.status, 200, r.text); return (JSON.parse(r.text).results as { id: number; ok: boolean; stale?: boolean; reason?: string }[]).map((x) => [x.id, x.ok, x.stale ?? false, x.reason ?? '']) }
  const approvals = (id: number) => db.a.websiteOfferEvent.count({ where: { productId: id, websiteId: 'a1', kind: 'APPROVED' } })
  const one = await make('Seen one'), two = await make('Seen two'), three = await make('Seen three'), four = await make('Seen four')

  // The owner's screen shows four waiting products. Then three of them change again: price and photo, photo only, shared details.
  const first = Object.fromEntries(await Promise.all([one, two, three, four].map(async (id) => [id, await looked('a1', id)])))
  await db.a.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'a1', productId: one } }, data: { priceUsd: 65, imageKeys: [b] } })
  await db.a.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'a1', productId: two } }, data: { imageKeys: [c] } })
  await db.a.product.update({ where: { id: three }, data: { sizes: 'XL only', updatedBy: 'a helper' } })
  assert.notStrictEqual(await looked('a1', one), first[one]); assert.notStrictEqual(await looked('a1', two), first[two]); assert.notStrictEqual(await looked('a1', three), first[three]); assert.strictEqual(await looked('a1', four), first[four])
  // The yes from the old screen: only the one that did not change goes on show.
  assert.deepStrictEqual(await yes([one, two, three, four].map((id) => ({ id, seen: first[id] }))), [[one, false, true, STALE], [two, false, true, STALE], [three, false, true, STALE], [four, true, false, '']])
  assert.deepStrictEqual([await state('a1', one), await state('a1', two), await state('a1', three), await state('a1', four)], [[false, true, 65, b], [false, true, 40, c], [false, true, 40, a], [true, false, 40, a]])
  assert.deepStrictEqual([await approvals(one), await approvals(two), await approvals(three), await approvals(four)], [1, 1, 1, 2], 'nothing new is written down for the three')
  for (const id of [one, two, three]) assert.strictEqual((await call(A1.host, `/p/${(await db.a.product.findUniqueOrThrow({ where: { id } })).slug}`)).status, 404, `customers still do not see ${id}`)
  // The one sheet for a product says the same: with the old value, and with none.
  const sheet = (id: number, seen?: string, more: object = {}) => asOwner(A, `${SITES}/a1/products/${id}`, 'PUT', { ...offer({ title: 'Seen one', priceUsd: 65, imageKeys: [b] }), ...more, ...(seen === undefined ? {} : { seen }) })
  for (const r of [await sheet(one, first[one]), await sheet(one)]) { assert.strictEqual(r.status, 409, r.text); assert.strictEqual(JSON.parse(r.text).error, STALE) }
  assert.deepStrictEqual(await state('a1', one), [false, true, 65, b])
  // Going back to an earlier approval is a yes too.
  const before = (JSON.parse((await asOwner(A, `${SITES}/a1/products/${one}`)).text).events as { id: number; canGoBack: boolean }[]).find((e) => e.canGoBack)!
  assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${one}`, 'POST', { eventId: before.id, seen: first[one] })).status, 409); assert.strictEqual((await asOwner(A, `${SITES}/a1/products/${one}`, 'POST', { eventId: before.id })).status, 409)

  // A second session opens the list again and says yes to what is there now.
  assert.deepStrictEqual(await yes([{ id: one, seen: await looked('a1', one) }, { id: two, seen: await looked('a1', two) }]), [[one, true, false, ''], [two, true, false, '']])
  assert.deepStrictEqual([await state('a1', one), await state('a1', two)], [[true, false, 65, b], [true, false, 40, c]])
  const shownThree = await sheet(three, await looked('a1', three), offer({ title: 'Seen three', priceUsd: 40, imageKeys: [a] })); assert.strictEqual(shownThree.status, 200, shownThree.text)
  // A value from one website is no yes on the other; the other website and the stock are as they were.
  assert.deepStrictEqual(await yes([{ id: one, seen: await looked('a1', one) }], 'a2'), [[one, false, true, STALE]])
  for (const id of [one, two, three, four]) { assert.deepStrictEqual(await state('a2', id), [false, true, 40, a]); assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 7) }
  assert.strictEqual(await db.b.websiteOfferEvent.count({ where: { shown: { path: ['title'], string_starts_with: 'Seen' } } }), 0)

  // Two people at the very same moment, twelve times: a yes and a change of the product. Afterwards the product is either
  // on show exactly as the yes saw it, or off and waiting. Never on show with details nobody looked at.
  const race = await make('Seen race'), sizes = () => db.a.product.findUniqueOrThrow({ where: { id: race }, select: { sizes: true } })
  let shown = 0, refused = 0
  for (let i = 0; i < 12; i++) {
    const cur = await row('a1', race); if (cur.live) await db.a.product.update({ where: { id: race }, data: { fitNote: `round ${i}`, updatedBy: 'a helper' } })
    const seen = await looked('a1', race), was = (await sizes()).sizes
    const [said] = await Promise.all([yes([{ id: race, seen }]), db.a.product.update({ where: { id: race }, data: { sizes: `size ${i}`, updatedBy: 'a helper' } })])
    const after = await row('a1', race), last = await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: race, websiteId: 'a1' }, orderBy: { id: 'desc' } })
    if (said[0][1]) shown++; else { refused++; assert.strictEqual(said[0][2], true, String(said[0][3])) }
    if (after.live) { assert.strictEqual(last.kind, 'APPROVED'); assert.strictEqual((last.shown as { facts: { sizes: string | null } }).facts.sizes, (await sizes()).sizes, `round ${i}: on show with sizes nobody looked at`) }
    else { assert.strictEqual(after.needsApproval, true, `round ${i}`); if (said[0][1]) assert.strictEqual((await db.a.websiteOfferEvent.findFirstOrThrow({ where: { productId: race, websiteId: 'a1', kind: 'APPROVED' }, orderBy: { id: 'desc' } }).then((e) => (e.shown as { facts: { sizes: string | null } }).facts.sizes)), was, `round ${i}: the yes was for the sizes it saw`) }
  }
  assert.strictEqual(shown + refused, 12)
})

// ZP-1331, review of 31 Dec 12:08: the row an owner looks at and the value their yes carries come from one moment. The
// service is called here directly, with a database handle that lets a second session change the price in the middle.
const asBusinessA = <T>(fn: () => Promise<T>): Promise<T> => {
  const store = (globalThis as Record<symbol, unknown>)[Symbol.for('vyra.business')] as { run<R>(b: unknown, f: () => R): R } | undefined
  assert.ok(store, 'the server keeps the business of a request here')
  return store.run({ id: 'a', brand: {}, websites: { a1: A1.host, a2: A2.host }, databaseUrl: state.businessUrls.a, imageDir: path.join(state.mediaRoot, 'a'), storefrontHosts: [], adminHosts: [A.adminHost] }, fn)
}
test('approval: a price that changes while the list is loading is never approved unseen; nor after loading, nor during the yes', async () => {
  const svc = await import('../../src/lib/websites/service')
  const STALE = 'This changed after you looked at it. Look at it again, then say yes.'
  const photo = await upload(A, '#204060')
  const make = async (name: string) => { const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name, priceUsd: 40, quantity: 7, websiteIds: ['a1', 'a2'], description: 'Cotton.' }))); await db.a.product.update({ where: { id }, data: { publicDescription: 'Linen.', updatedBy: 'a helper' } }); return id }
  const row = (id: number) => db.a.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: 'a1', productId: id } } })
  const setPrice = (id: number, priceUsd: number) => db.a.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'a1', productId: id } }, data: { priceUsd } })
  const approvals = (id: number) => db.a.websiteOfferEvent.findMany({ where: { productId: id, websiteId: 'a1', kind: 'APPROVED' }, orderBy: { id: 'asc' } })
  const priceOf = (e: { shown: unknown }) => (e.shown as { priceUsd: number | null }).priceUsd

  // 1. During loading. Session one opens the waiting list; right after its first read of the offers, session two makes $40 into $65.
  const during = await make('Timing during'), before = (await approvals(during)).length
  let fired = 0
  const slow = db.a.$extends({ query: { websiteOffer: { async findMany({ args, query }) { const r = await query(args); if (!fired++) await setPrice(during, 65); return r } } } }) as unknown as PrismaClient
  const list = await asBusinessA(() => svc.listWebsiteProducts(slow, 'a1', { q: 'Timing during', page: 1, showing: false, waiting: true }))
  assert.strictEqual(fired > 0, true, 'the second session did change the price in the middle'); assert.strictEqual(Number((await row(during)).priceUsd), 65)
  const looked1 = list.products.find((x) => x.id === during)!
  assert.ok(looked1?.seen, 'the row is in the list with what a yes is for')
  const said = await asBusinessA(() => svc.approveWaiting(db.a, 'a1', [{ id: during, seen: looked1.seen! }], 'owner'))
  const now = await row(during), events = await approvals(during)
  // Whatever the list showed, a product on show must show exactly that price.
  assert.ok(!(now.live && Number(now.priceUsd) !== looked1.offer!.priceUsd), `the owner looked at $${looked1.offer!.priceUsd} and the website now shows $${Number(now.priceUsd)}`)
  assert.strictEqual(looked1.offer!.priceUsd, 40, 'the list shows the moment it began to load')
  assert.deepStrictEqual(said.map((x) => [x.id, x.ok, x.ok ? '' : x.reason]), [[during, false, STALE]])
  assert.deepStrictEqual([now.live, now.needsApproval, Number(now.priceUsd), events.length - before], [false, true, 65, 0], 'still waiting, and nothing new is written down')
  // The owner opens the list again, sees $65 and says yes to that.
  const again = (await asBusinessA(() => svc.listWebsiteProducts(db.a, 'a1', { q: 'Timing during', page: 1, showing: false, waiting: true }))).products.find((x) => x.id === during)!
  assert.strictEqual(again.offer!.priceUsd, 65)
  assert.deepStrictEqual((await asBusinessA(() => svc.approveWaiting(db.a, 'a1', [{ id: during, seen: again.seen! }], 'owner'))).map((x) => x.ok), [true])
  assert.deepStrictEqual([(await row(during)).live, priceOf((await approvals(during)).at(-1)!)], [true, 65])

  // 2. After loading, through the screens of two signed-in sessions (the owner's list, then a change, then the old yes).
  const afterId = await make('Timing after'), seenAfter = await looked('a1', afterId); await setPrice(afterId, 65)
  const r = await asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id: afterId, seen: seenAfter }] }); assert.strictEqual(r.status, 200, r.text)
  assert.deepStrictEqual((JSON.parse(r.text).results as { ok: boolean; reason?: string }[]).map((x) => [x.ok, x.reason]), [[false, STALE]])
  assert.deepStrictEqual([(await row(afterId)).live, (await approvals(afterId)).length], [false, 1])

  // 3. During the yes, twelve times: a yes and a change of price at the very same moment. On show only ever at the price that was looked at.
  const race = await make('Timing race')
  for (let i = 0; i < 12; i++) {
    const cur = await row(race); if (cur.live) await db.a.product.update({ where: { id: race }, data: { fitNote: `round ${i}`, updatedBy: 'a helper' } })
    const was = Number((await row(race)).priceUsd), next = was === 40 ? 65 : 40, seen = await looked('a1', race), count = (await approvals(race)).length
    const [reply] = await Promise.all([asOwner(A, `${SITES}/a1/approve`, 'POST', { items: [{ id: race, seen }] }), setPrice(race, next)])
    const ok = (JSON.parse(reply.text).results as { ok: boolean }[])[0].ok, written = (await approvals(race)).slice(count)
    if (ok) { assert.strictEqual(written.length, 1, `round ${i}`); assert.strictEqual(priceOf(written[0]), was, `round ${i}: the yes was for $${was}`) }
    else assert.strictEqual(written.length, 0, `round ${i}: a refused yes writes nothing down`)
    assert.strictEqual(Number((await row(race)).priceUsd), next, `round ${i}: the change itself is kept`)
  }
  for (const id of [during, afterId, race]) assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 7, 'stock is as it was')
})

// Checkpoint 21: more than two sessions. Several yeses, a helper's changes and a taking-off at the very same moment.
// Review of checkpoint 21: the earlier version of this sent six requests with ONE owner's sign-in and threw away what
// happened to the helpers. Here every request comes from its own sign-in (the owner signed in three times, a manager signed
// in three times, two helpers signed in once each), through the app, and every answer is checked against what was written.
test('approval: six separate sign-ins (owner and manager) say yes at the same moment while two signed-in helpers change the price and the owner takes it off', async () => {
  const STALE = 'This changed after you looked at it. Look at it again, then say yes.', photo = await upload(A, '#406080')
  const make = async (name: string) => { const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name, priceUsd: 40, quantity: 7, websiteIds: ['a1', 'a2'], description: 'Cotton.' }))); await db.a.product.update({ where: { id }, data: { publicDescription: 'Linen.', updatedBy: 'a helper' } }); return id }
  const row = (site: string, id: number) => db.a.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: site, productId: id } } })
  const events = (site: string, id: number) => db.a.websiteOfferEvent.findMany({ where: { productId: id, websiteId: site }, orderBy: { id: 'asc' } })
  const told = (r: Reply) => (JSON.parse(r.text).results as { ok: boolean; reason?: string }[])[0]
  // People of business A, each with a password of their own kind, signed in separately.
  const boss = await db.a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  for (const [username, role] of [['six-manager', 'MANAGER'], ['six-helper-1', 'CREATOR'], ['six-helper-2', 'CREATOR']] as const) await db.a.user.upsert({ where: { username }, create: { username, password: boss.password, fullName: username, role }, update: { role, active: true } })
  const signIn = async (username: string) => { const r = await call(A.adminHost, '/api/auth/login', { json: { username, password: A.password } }); assert.strictEqual(r.status, 200, `${username}: ${r.text}`); return r.headers['set-cookie']![0].split(';')[0] }
  // A sign-in's pass carries the second it was made, so one person's sign-ins are made more than a second apart: each is
  // then a pass of its own, as from another phone.
  const owners: string[] = [], managers: string[] = []
  for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 1_200)); owners.push(await signIn(boss.username)); managers.push(await signIn('six-manager')) }
  const helpers = [await signIn('six-helper-1'), await signIn('six-helper-2')]
  const six = [owners[0], managers[0], owners[1], managers[1], owners[2], managers[2]]
  assert.strictEqual(new Set([...six, ...helpers, cookie.a]).size, 9, 'every sign-in is its own')
  const yes = (who: string, site: string, id: number, seen: string) => call(A.adminHost, `${SITES}/${site}/approve`, { method: 'POST', json: { items: [{ id, seen }] }, cookie: who })
  // A helper may not say yes at all.
  const probe = await make('Helper cannot say yes'), probeSeen = await looked('a1', probe), no = await yes(helpers[0], 'a1', probe, probeSeen)
  assert.ok(no.status === 403 || (no.status === 200 && !told(no).ok), `a helper's yes: ${no.status} ${no.text.slice(0, 200)}`); assert.strictEqual((await row('a1', probe)).live, false)

  // 1. Six sign-ins say yes to one product on one website.
  const many = await make('Many yeses'), seen = await looked('a1', many), n = (await events('a1', many)).length
  const all = await Promise.all(six.map((who) => yes(who, 'a1', many, seen)))
  assert.deepStrictEqual(all.map((r) => r.status), Array(6).fill(200), all.map((r) => r.text).join('\n'))
  assert.ok(all.some((r) => told(r).ok), 'a yes counts'); for (const r of all) if (!told(r).ok) assert.ok(['It is on show already.', STALE].includes(told(r).reason!), told(r).reason)
  const written = (await events('a1', many)).slice(n); assert.deepStrictEqual(written.map((e) => e.kind), ['APPROVED'], 'written down once')
  assert.ok([boss.username, 'six-manager'].includes(written[0].by), written[0].by); assert.strictEqual((await row('a1', many)).approvedBy, written[0].by, 'the website names the person whose yes was written')
  assert.deepStrictEqual([(await row('a1', many)).live, Number((await row('a1', many)).priceUsd ?? 40)], [true, 40])
  assert.deepStrictEqual([(await row('a2', many)).live, (await row('a2', many)).needsApproval], [false, true], 'the other website still waits for its own yes')

  // 2. Both websites at the same moment: owner, manager, owner on one; manager, owner, manager on the other.
  const two = await make('Two websites at once'), s1 = await looked('a1', two), s2 = await looked('a2', two), n1 = (await events('a1', two)).length, n2 = (await events('a2', two)).length
  const both = await Promise.all([yes(six[0], 'a1', two, s1), yes(six[1], 'a1', two, s1), yes(six[2], 'a1', two, s1), yes(six[3], 'a2', two, s2), yes(six[4], 'a2', two, s2), yes(six[5], 'a2', two, s2)])
  assert.deepStrictEqual(both.map((r) => r.status), Array(6).fill(200)); assert.ok(both.slice(0, 3).some((r) => told(r).ok) && both.slice(3).some((r) => told(r).ok))
  assert.deepStrictEqual([(await events('a1', two)).slice(n1).map((e) => e.kind), (await events('a2', two)).slice(n2).map((e) => e.kind)], [['APPROVED'], ['APPROVED']]); assert.deepStrictEqual([(await row('a1', two)).live, (await row('a2', two)).live], [true, true])

  // 3. Sixteen times, within the same few hundredths of a second, everything through the app from separate sign-ins:
  //    three yeses for the $40 that was looked at (owner, manager, owner); the manager, from another sign-in, saves it at
  //    $65; the owner, from another sign-in, takes it off; two signed-in helpers try to change it (the app lets no helper
  //    change a product that is on a website, so each must be refused and leave nothing). Beside them, two changes by
  //    somebody who may not approve are made inside the program itself (no screen leads there today), at $70 and $75.
  //    Every answer is checked against what the database wrote.
  const seenKinds = new Set<string>(), tally = { managerSaved: 0, managerRefused: 0, insideKept: 0, insideRefused: 0, tookOff: 0, yesWritten: 0 }
  for (let i = 0; i < 16; i++) {
    const id = await make(`Crowd ${i}`), looked40 = await looked('a1', id), before = (await events('a1', id)).length, is = await row('a1', id), form = formOf(await opened(A, id))
    const put = (who: string, priceUsd: number | null, live: boolean) => call(A.adminHost, `${SITES}/a1/products/${id}`, { method: 'PUT', cookie: who, json: { title: is.title, priceUsd, imageKeys: is.imageKeys, live } })
    const facts = async () => JSON.stringify({ ...(await db.a.product.findUniqueOrThrow({ where: { id } })), updatedAt: 0 }), factsWas = await facts()
    const inside = (priceUsd: number, by: string) => asBusinessA(() => db.a.$transaction(async (tx) => { await heldRevision(tx, 'a1', id); return recordOffer(tx, 'a1', { productId: id, title: is.title, priceUsd, imageKeys: is.imageKeys, live: true }, by, false) })).then((kept) => ({ kept, error: null as unknown }), (error: unknown) => ({ kept: null, error }))
    // Each starts a few thousandths of a second early or late, differently every round, so that every order happens.
    // In every second round the yeses tend to be first; in the others anybody is.
    const soon = <T>(does: () => Promise<T>, isYes = false): Promise<T> => new Promise<void>((r) => setTimeout(r, i % 2 ? Math.floor(Math.random() * 60) : isYes ? Math.floor(Math.random() * 10) : 25 + Math.floor(Math.random() * 60))).then(does)
    const [a, b, c, saved, took, h1, h2, in1, in2] = await Promise.all([soon(() => yes(six[0], 'a1', id, looked40), true), soon(() => yes(six[1], 'a1', id, looked40), true), soon(() => yes(six[2], 'a1', id, looked40), true), soon(() => put(six[3], 65, true)), soon(() => put(six[4], null, false)),
      soon(() => put(helpers[0], 90, true)), soon(() => call(A.adminHost, `${EDIT}/${id}`, { method: 'PUT', cookie: helpers[1], json: { ...form, priceUsd: 95 } })), soon(() => inside(70, 'inside-1')), soon(() => inside(75, 'inside-2'))])
    const since = (await events('a1', id)).slice(before), now = await row('a1', id), last = since.at(-1)
    const price = (e: { shown: unknown }) => (e.shown as { priceUsd: number | null }).priceUsd, by = (name: string) => since.filter((e) => e.by === name), round = `round ${i} [${since.map((e) => `${e.kind} ${price(e) ?? '-'} ${e.by}`).join(' | ')}]`
    // The signed-in helpers: refused, and nothing of theirs anywhere.
    for (const [r, name] of [[h1, 'six-helper-1'], [h2, 'six-helper-2']] as const) { assert.strictEqual(r.status, 403, `${round}: ${name} was answered ${r.status} ${r.text.slice(0, 200)}`); assert.strictEqual(by(name).length, 0, `${round}: ${name} was refused and something of theirs is written`) }
    assert.ok(![90, 95].includes(Number(now.priceUsd)) && !since.some((e) => [90, 95].includes(price(e) ?? 0)), `${round}: a refused helper's price is somewhere`)
    assert.strictEqual(await facts(), factsWas, `${round}: the product itself changed`)
    // The changes inside the program: kept as waiting under their own name at their own price, or already the same, or
    // refused with nothing written. Never a yes.
    for (const [r, name, usd] of [[in1, 'inside-1', 70], [in2, 'inside-2', 75]] as const) {
      // An error here would be the database ending it (a ring of waiting): that is a fault, not a refusal.
      if (r.error) assert.fail(`${round}: ${name} ended with an error: ${String(r.error)}`)
      else { tally.insideKept++; assert.deepStrictEqual(r.kept, { live: false, needsApproval: true }, `${round}: ${name}`); assert.deepStrictEqual(by(name).map((e) => [e.kind, price(e)]), [['NEEDS_APPROVAL', usd]], `${round}: ${name} was told it is kept`) }
    }
    // The manager's save at $65 from another sign-in: it is that manager's own yes for $65 (200), or it is refused (409)
    // because the product waits and the manager did not say what was looked at; then nothing of it is written.
    const at65 = since.filter((e) => price(e) === 65)
    if (saved.status === 200) { tally.managerSaved++; assert.deepStrictEqual(at65.map((e) => [e.kind, e.by]), [['APPROVED', 'six-manager']], round) }
    else { tally.managerRefused++; assert.strictEqual(saved.status, 409, `${round}: the save was answered ${saved.status} ${saved.text.slice(0, 200)}`); assert.strictEqual(at65.length, 0, `${round}: the save was refused and $65 is written`) }
    // The owner's taking off: done, or refused because it changed meanwhile.
    const off = since.filter((e) => e.kind === 'WITHDRAWN')
    if (took.status === 200) { tally.tookOff++; assert.ok(off.length <= 1 && off.every((e) => e.by === boss.username), round) } else { assert.strictEqual(took.status, 409, `${round}: taking off answered ${took.status} ${took.text.slice(0, 200)}`); assert.strictEqual(off.length, 0, round) }
    // The three yeses for $40: every one is answered; at most one is written, by the owner or the manager; and it is
    // written only while the product is still exactly what was looked at, so nothing at all is written before it.
    for (const r of [a, b, c]) assert.strictEqual(r.status, 200, `${round}: a yes answered ${r.status} ${r.text.slice(0, 200)}`)
    const yes40 = since.filter((e) => e.kind === 'APPROVED' && (price(e) ?? 40) === 40)
    assert.ok(yes40.length <= 1, `${round}: ${yes40.length} yeses for $40 counted`); tally.yesWritten += yes40.length
    if (yes40.length) { assert.strictEqual(since[0], yes40[0], `${round}: a yes was written after the product had changed`); assert.ok([boss.username, 'six-manager'].includes(yes40[0].by), yes40[0].by) }
    const toldYes = [a, b, c].filter((r) => told(r).ok).length
    assert.strictEqual(toldYes > 0, yes40.length === 1, `${round}: ${toldYes} were told yes and ${yes40.length} yeses are written`)
    for (const r of [a, b, c]) if (!told(r).ok) assert.ok(typeof told(r).reason === 'string' && told(r).reason!.length > 5, `${round}: a no without a reason`)
    // What the website shows now is exactly what the last thing written says.
    assert.ok(last, `${round}: nothing was written`); seenKinds.add(last.kind)
    if (last.kind === 'APPROVED') { assert.deepStrictEqual([now.live, now.needsApproval, Number(now.priceUsd ?? 40), now.approvedBy], [true, false, price(last) ?? 40, last.by], round) }
    else if (last.kind === 'NEEDS_APPROVAL') assert.deepStrictEqual([now.live, now.needsApproval, Number(now.priceUsd)], [false, true, price(last)], round)
    else if (last.kind === 'WITHDRAWN') assert.deepStrictEqual([now.live, now.needsApproval], [false, false], round)
    else assert.fail(`${round}: the last thing written is ${last.kind}`)
    // The shop's own page agrees with it.
    assert.strictEqual((await call(A1.host, '/api/public/products')).text.includes(`Crowd ${i}`), now.live, `${round}: the shop's page and the record differ`)
    assert.deepStrictEqual([(await row('a2', id)).live, (await row('a2', id)).needsApproval], [false, true], `${round}: the other website is as it was`)
    assert.strictEqual((await db.a.product.findUniqueOrThrow({ where: { id } })).currentQuantity, 7)
  }
  console.log(`# approvals, what happened in sixteen rounds: ${JSON.stringify(tally)}; ended with ${[...seenKinds].sort().join(', ')}`)
  // The rounds must really have gone different ways, or this test has shown less than it says.
  assert.ok(tally.yesWritten >= 1 && tally.yesWritten < 16, `a yes won in ${tally.yesWritten} of 16 rounds`); assert.ok(tally.managerSaved >= 1 && tally.insideKept >= 1 && tally.tookOff >= 1, JSON.stringify(tally))
  console.log(`# approvals, eight rounds ended with: ${[...seenKinds].sort().join(', ')}`)
  await db.a.user.updateMany({ where: { username: { startsWith: 'six-' } }, data: { active: false } })
})

// ZP-981, review of 31 Dec 12:08: a form that was opened earlier never writes its old counts over newer ones.
test('stock by size: an old open form never overwrites newer counts or stock; a real clash is told and nothing is written', async () => {
  const photo = await upload(A, '#557799')
  const v = (size: string, quantity: number) => ({ size, colour: '', quantity })
  const make = async (name: string) => added(await asOwner(A, ADD, 'POST', fresh([photo], { name, priceUsd: 20, sizes: 'S, M', variants: [v('S', 2), v('M', 3)], websiteIds: ['a1'] }))).id
  const now = async (id: number) => { const p = await db.a.product.findUniqueOrThrow({ where: { id }, select: { currentQuantity: true, publicDescription: true, variants: { orderBy: { id: 'asc' }, select: { size: true, quantity: true } } } }); return [p.currentQuantity, p.variants.map((x) => `${x.size}:${x.quantity}`).join(' '), p.publicDescription] }
  const moves = (id: number) => db.a.stockMovement.count({ where: { productId: id, movementType: 'ADJUSTMENT' } })
  const sell = async (id: number) => { const r = await asOwner(A, '/api/sales', 'POST', { saleDate: new Date().toISOString(), paymentType: 'CASH', cashAmount: 20, creditAmount: 0, items: [{ productId: id, quantity: 1, unitPrice: 20 }] }); assert.ok(r.status < 300, r.text) }
  const save = (id: number, form: object) => asOwner(A, `${EDIT}/${id}`, 'PUT', form)

  // A. Opened at 5 (S 2, M 3). One is sold at the till: 4. The old form is saved with only its description changed.
  const a = await make('Stale after sale'), formA = formOf(await opened(A, a)); assert.deepStrictEqual(await now(a), [5, 'S:2 M:3', null])
  await sell(a); assert.strictEqual((await now(a))[0], 4)
  const a1 = await save(a, { ...formA, description: 'Soft cotton.' }); assert.strictEqual(a1.status, 200, a1.text)
  assert.deepStrictEqual([await now(a), await moves(a)], [[4, 'S:2 M:3', 'Soft cotton.'], 0], 'the sale is kept: the stock is 4, and nothing set it back to 5')
  // The same old form, now with other counts that add up to the same 5: a real clash. Told, and nothing is written.
  const a2 = await save(a, { ...formA, variants: [v('S', 3), v('M', 2)] }); assert.strictEqual(a2.status, 409, a2.text)
  assert.match(JSON.parse(a2.text).fieldErrors.variants ?? JSON.parse(a2.text).fieldErrors.quantity, /changed to 4 while you were here/); assert.strictEqual(JSON.parse(a2.text).quantity, 4)
  assert.deepStrictEqual([await now(a), await moves(a)], [[4, 'S:2 M:3', 'Soft cotton.'], 0])
  // Opened again after the sale: the form says 4 in stock and S 2, M 3. Saved as it is, the stock stays 4.
  const formA3 = formOf(await opened(A, a)); assert.strictEqual(formA3.stockWas, 4)
  const a3 = await save(a, { ...formA3, description: 'Softer cotton.' }); assert.strictEqual(a3.status, 200, a3.text)
  assert.deepStrictEqual([await now(a), await moves(a)], [[4, 'S:2 M:3', 'Softer cotton.'], 0], 'counts nobody touched do not set the stock back to their sum')
  // The owner counts again, S 2 and M 2: saved, and the stock is still 4 with no correction needed. Then M 1: the stock follows to 3.
  const a4 = await save(a, { ...formOf(await opened(A, a)), variants: [v('S', 2), v('M', 2)] }); assert.strictEqual(a4.status, 200, a4.text); assert.deepStrictEqual([(await now(a)).slice(0, 2), await moves(a)], [[4, 'S:2 M:2'], 0])
  const a5 = await save(a, { ...formOf(await opened(A, a)), variants: [v('S', 2), v('M', 1)] }); assert.strictEqual(a5.status, 200, a5.text); assert.deepStrictEqual([(await now(a)).slice(0, 2), await moves(a)], [[3, 'S:2 M:1'], 1])

  // B. Two sessions have the product open at S 2, M 3. The second moves one from M to S: the total stays 5.
  const b = await make('Stale same total'), one = formOf(await opened(A, b)), two = formOf(await opened(A, b))
  const b0 = await save(b, { ...two, variants: [v('S', 3), v('M', 2)] }); assert.strictEqual(b0.status, 200, b0.text); assert.deepStrictEqual((await now(b)).slice(0, 2), [5, 'S:3 M:2'])
  // The first saves its old form with only the description changed: the newer counts stay.
  const b1 = await save(b, { ...one, description: 'Linen.' }); assert.strictEqual(b1.status, 200, b1.text)
  assert.deepStrictEqual(await now(b), [5, 'S:3 M:2', 'Linen.'], 'the newer counts are kept')
  // The first now changes counts in its old form (S 1, M 4, again 5): a real clash. Told what the counts are now; nothing is written.
  const b2 = await save(b, { ...one, variants: [v('S', 1), v('M', 4)] }); assert.strictEqual(b2.status, 409, b2.text)
  assert.match(JSON.parse(b2.text).fieldErrors.variants, /were counted again while you were here/); assert.deepStrictEqual((JSON.parse(b2.text).variants as { size: string; quantity: number }[]).map((x) => `${x.size}:${x.quantity}`), ['S:3', 'M:2'])
  assert.deepStrictEqual(await now(b), [5, 'S:3 M:2', 'Linen.'])
  // A form that does not say what it saw cannot change counts that are there.
  const { variantsWas: _w, ...blind } = formOf(await opened(A, b)) as Record<string, unknown>
  const b3 = await save(b, { ...blind, variants: [v('S', 1), v('M', 4)] }); assert.strictEqual(b3.status, 409, b3.text); assert.deepStrictEqual((await now(b)).slice(0, 2), [5, 'S:3 M:2'])
  // Opened again, the same change goes through.
  const b4 = await save(b, { ...formOf(await opened(A, b)), variants: [v('S', 1), v('M', 4)] }); assert.strictEqual(b4.status, 200, b4.text); assert.deepStrictEqual([(await now(b)).slice(0, 2), await moves(b)], [[5, 'S:1 M:4'], 0])
  // Two saves of different counts at the very same moment, from the same view: one is kept, the other is told.
  const c = await make('Stale at once'), view = formOf(await opened(A, c))
  const both = await Promise.all([save(c, { ...view, variants: [v('S', 4), v('M', 1)] }), save(c, { ...view, variants: [v('S', 0), v('M', 5)] })])
  assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 409], both.map((r) => r.text).join(' | ')); assert.ok(['S:4 M:1', 'S:0 M:5'].includes((await now(c))[1] as string)); assert.strictEqual((await now(c))[0], 5)
})

// ZP-981/982, review of 31 Dec 12:08: no size may end at nothing or less on a website that sells the product cheaper.
test('price by size: a website with its own lower price can never make a size cost nothing or less', async () => {
  const photo = await upload(A, '#885533')
  const d = (size: string, priceDiffUsd: number) => ({ size, colour: '', quantity: null, priceDiffUsd })
  const { id } = added(await asOwner(A, ADD, 'POST', fresh([photo], { name: 'Guard tee', priceUsd: 20, sizes: 'S, M', variants: [d('S', -15), d('M', 0)], websiteIds: ['a1', 'a2'] })))
  const offerRow = (site: string) => db.a.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId: site, productId: id } } })
  // Website two wants to sell it for $10: Small would cost -$5 there. Refused, and it stays at $20.
  const low = await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', { ...offer({ title: 'Guard tee', priceUsd: 10, imageKeys: [photo] }), seen: await looked('a2', id) })
  assert.strictEqual(low.status, 400, low.text); assert.match(JSON.parse(low.text).fieldErrors.priceUsd, /S would cost nothing or less/); assert.strictEqual(Number((await offerRow('a2')).priceUsd), 20)
  // $16 leaves Small at $1: allowed.
  const fine = await asOwner(A, `${SITES}/a2/products/${id}`, 'PUT', { ...offer({ title: 'Guard tee', priceUsd: 16, imageKeys: [photo] }), seen: await looked('a2', id) }); assert.strictEqual(fine.status, 200, fine.text)
  // Now the owner makes Small $18 less: fine on the product's $20, nothing or less on website two's $16. Refused; nothing changes.
  const form = formOf(await opened(A, id)), worse = await asOwner(A, `${EDIT}/${id}`, 'PUT', { ...form, variants: [d('S', -18), d('M', 0)] })
  assert.strictEqual(worse.status, 400, worse.text); assert.match(JSON.parse(worse.text).fieldErrors.variants, /S would cost nothing or less on .*which sells this for \$16/)
  assert.deepStrictEqual((await db.a.productVariant.findMany({ where: { productId: id }, orderBy: { id: 'asc' } })).map((x) => Number(x.priceDiffUsd)), [-15, 0])
  // What customers get on the two websites: $5 and $20 on one, $1 and $16 on the other.
  const slug = (await db.a.product.findUniqueOrThrow({ where: { id } })).slug!
  for (const [host, from] of [[A1.host, 'From $5'], [A2.host, 'From $1']] as const) { const page = (await call(host, `/search?q=guard`)).text; assert.ok(page.includes(from), `${host} says ${from}`); assert.strictEqual((await call(host, `/p/${slug}`)).status, 200) }
})

// ZP-1331/ZP-981, review of 31 Dec 13:55: the owner has the product form open; somebody else changes what one website shows;
// the owner saves the old form with only the description changed. Nothing they did not see may go on show by that.
test('approval: an old open product form never approves a price, photo or taking-off its owner did not see', async () => {
  const svc = await import('../../src/lib/websites/service')
  const photo = await upload(A, '#335577'), other = await upload(A, '#775533')
  const make = async (name: string) => added(await asOwner(A, ADD, 'POST', fresh([photo], { name, priceUsd: 40, quantity: 7, websiteIds: ['a1', 'a2'], description: 'Cotton.' }))).id
  const row = (id: number, websiteId = 'a1') => db.a.websiteOffer.findUniqueOrThrow({ where: { websiteId_productId: { websiteId, productId: id } } })
  const all = async (id: number) => {
    const [a1, a2, p, yes] = await Promise.all([row(id), row(id, 'a2'), db.a.product.findUniqueOrThrow({ where: { id } }), db.a.websiteOfferEvent.count({ where: { productId: id, kind: 'APPROVED' } })])
    return { a1: [a1.live, a1.needsApproval, Number(a1.priceUsd), a1.imageKeys.join()], a2: [a2.live, a2.needsApproval, Number(a2.priceUsd)], description: p.publicDescription, stock: p.currentQuantity, approvals: yes }
  }
  // The other session: its own connection to the database, as a helper (waits for a yes) or as a manager (approved at once).
  const other2 = (id: number, change: object, approver = false) => asBusinessA(async () => { const o = await row(id); await svc.saveOffer(db.a, 'a1', { productId: id, title: o.title, priceUsd: Number(o.priceUsd), imageKeys: o.imageKeys, live: true, ...change }, approver ? 'a manager' : 'a helper', approver) })
  const save = (id: number, form: object) => asOwner(A, `${EDIT}/${id}`, 'PUT', form)
  const cases: [string, object, boolean, (s: Awaited<ReturnType<typeof all>>['a1']) => void][] = [
    ['a helper asks for $65', { priceUsd: 65 }, false, (s) => assert.deepStrictEqual(s.slice(0, 3), [false, true, 65])],
    ['a helper asks for another photo', { imageKeys: [other] }, false, (s) => assert.deepStrictEqual([s[0], s[1], s[3]], [false, true, other])],
    ['somebody took it off this website', { live: false }, false, (s) => assert.deepStrictEqual(s.slice(0, 2), [false, false])],
    ['a manager made it $65', { priceUsd: 65 }, true, (s) => assert.deepStrictEqual(s.slice(0, 3), [true, false, 65])],
  ]
  for (const [what, change, approver, check] of cases) {
    const id = await make(`Old form ${what}`), form = formOf(await opened(A, id))
    await other2(id, change, approver); const before = await all(id); check(before.a1)
    const r = await save(id, { ...form, description: 'Linen.' })
    assert.strictEqual(r.status, 409, `${what}: ${r.text}`)
    assert.match(JSON.parse(r.text).fieldErrors.websiteIds, /changed while you were here/, what)
    assert.deepStrictEqual(await all(id), before, `${what}: nothing is written, approved, put back, moved in stock or changed on the other website`)
    // Opened again, the owner sees it ("its own price, $65", or the website no longer ticked) and the same save goes through.
    const again = await opened(A, id), r2 = await save(id, { ...formOf(again), description: 'Linen.' }); assert.strictEqual(r2.status, 200, `${what}: ${r2.text}`)
    const after = await all(id); assert.strictEqual(after.description, 'Linen.'); assert.strictEqual(after.stock, 7); assert.deepStrictEqual(after.a2.slice(0, 2), [true, false])
    if ('live' in change) { assert.ok(!again.websiteIds.includes('a1'), 'the form opened again no longer has this website ticked'); assert.deepStrictEqual(after.a1.slice(0, 2), [false, false], 'and it stays off') }
    else if ('priceUsd' in change) { assert.ok(JSON.stringify(again.own).includes('65'), 'the form opened again shows the $65'); assert.deepStrictEqual(after.a1.slice(0, 3), [true, false, 65]) }
    else assert.deepStrictEqual([after.a1[0], after.a1[3]], [true, other])
  }
  // A form that does not say what it saw of the websites cannot save over them. With nothing changed in between, it saves.
  const id = await make('Old form blind'), { offersWas: _o, ...blind } = formOf(await opened(A, id)) as Record<string, unknown>
  assert.strictEqual((await save(id, { ...blind, description: 'Linen.' })).status, 409)
  const fine = await save(id, { ...formOf(await opened(A, id)), description: 'Linen.' }); assert.strictEqual(fine.status, 200, fine.text)
})

// Checkpoint 24 (independent review of checkpoint 23: "session concurrency" for credits): through the app's own pages.
test('AI credits, the owner signed in on two phones and a manager on a third: "another look" tapped on all three at the same moment is set aside once; thrown away on one while another makes a photo never leaves credits set aside or a photo unpaid', async () => {
  const boss = await db.a.user.findFirstOrThrow({ where: { role: 'OWNER' } })
  await db.a.user.upsert({ where: { username: 'two-manager' }, create: { username: 'two-manager', password: boss.password, fullName: 'two-manager', role: 'MANAGER' }, update: { role: 'MANAGER', active: true } })
  const signIn = async (username: string) => { const r = await call(A.adminHost, '/api/auth/login', { json: { username, password: A.password } }); assert.strictEqual(r.status, 200, `${username}: ${r.text}`); return r.headers['set-cookie']![0].split(';')[0] }
  const one = await signIn(boss.username); await new Promise((r) => setTimeout(r, 1_200)); const two = await signIn(boss.username), manager = await signIn('two-manager'); assert.notStrictEqual(one, two)
  const as = (cookie: string, url: string, method = 'POST', json: unknown = {}) => call(A.adminHost, url, { cookie, method, json })
  await db.a.$transaction([db.a.studioEntry.create({ data: { eventId: `fund-two-phones-${Date.now()}`, kind: 'FUND', available: 1000, held: 0, actor: 'vyra' } }), db.a.studioAccount.update({ where: { id: 1 }, data: { available: { increment: 1000 } } })])
  const account = () => db.a.studioAccount.findUniqueOrThrow({ where: { id: 1 } }), journal = async () => { const { _sum } = await db.a.studioEntry.aggregate({ _sum: { available: true, held: true } }); return [_sum.available ?? 0, _sum.held ?? 0] }
  const adds = async () => { const x = await account(); assert.deepStrictEqual(await journal(), [x.available, x.held], 'the journal adds up to the balance'); return x }
  const piece = async () => (await db.a.captureDraft.create({ data: { imageMode: 'AI', referenceKeys: [await upload(A, '#335577')], generatedKeys: ['', '', ''] } })).id
  const make = async (id: number, cookie = one) => { let d; for (let i = 0; i < 10 && d?.status !== 'READY' && d?.status !== 'FAILED'; i++) d = JSON.parse((await as(cookie, `/api/capture/${id}/run`)).text).draft; return d }
  const heldFor = async (id: number) => (await db.a.studioEntry.aggregate({ where: { draftId: id }, _sum: { held: true } }))._sum.held ?? 0
  // Another look, on both phones at once, four times over.
  const id = await piece(); assert.strictEqual((await make(id)).status, 'READY')
  const look = { slot: 1, reason: 'change', words: 'A darker background', agreed: true }
  for (let round = 0; round < 4; round++) {
    const before = await adds(), taps = await Promise.all([one, two, manager].map((who) => as(who, `/api/capture/${id}/regenerate`, 'POST', look)))
    assert.ok(taps.every((t) => t.status === 200 || t.status === 409), taps.map((t) => `${t.status} ${t.text}`).join(' | ')); assert.ok(taps.some((t) => t.status === 200))
    const after = await adds(); assert.deepStrictEqual([before.available - after.available, after.held - before.held], [25, 25], `round ${round}: set aside once`)
    const [d1, d2] = await Promise.all([make(id, one), make(id, two)]); assert.ok([d1.status, d2.status].includes('READY'), `${d1.status} ${d2.status}`); assert.strictEqual(await heldFor(id), 0, `round ${round}`)
    assert.strictEqual(await db.a.studioEntry.count({ where: { draftId: id, unit: 'photo-1', kind: 'CHARGE' } }), round + 2, `round ${round}: charged once`)
  }
  // One phone throws the draft away while the other makes its photos.
  const tally = { thrown: 0, refused: 0 }
  for (let round = 0; round < 5; round++) {
    const d = await piece(); await as(one, `/api/capture/${d}/run`)
    const [step, away] = await Promise.all([as(two, `/api/capture/${d}/run`), (async () => { await new Promise((r) => setTimeout(r, round * 3)); return as(one, `/api/capture/${d}`, 'DELETE') })()])
    assert.ok([200, 400, 409].includes(step.status) && [200, 409].includes(away.status), `round ${round}: ${step.status} ${step.text} | ${away.status} ${away.text}`)
    if (away.status !== 200) { tally.refused++; assert.strictEqual((await as(one, `/api/capture/${d}`, 'DELETE')).status, 200) } else tally.thrown++
    const row = await db.a.captureDraft.findUniqueOrThrow({ where: { id: d } }), kinds = (await db.a.studioEntry.findMany({ where: { draftId: d }, orderBy: { id: 'asc' } })).map((e) => e.kind)
    assert.strictEqual(row.status, 'REJECTED', `round ${round}`); assert.strictEqual(await heldFor(d), 0, `round ${round}: nothing stays set aside`); assert.strictEqual(row.generatedKeys.filter(Boolean).length, kinds.filter((k) => k === 'CHARGE').length - 1, `round ${round}: every photo kept is a photo paid (${kinds.join(' ')})`)
    assert.strictEqual((await as(two, `/api/capture/${d}/run`)).status, 400); await adds()
  }
  console.log(`# two phones, thrown away while making, 5 rounds: ${JSON.stringify(tally)}`)
})
