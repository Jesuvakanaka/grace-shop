// ZP-981, feature review of 1 Jan 2027: the seller's list of one website's products with 1,000 products on it. What a page
// shows must be exactly what a plain reading of the tables gives, and the database must be asked only for that page.
// Made-up data; makes and drops its own two databases (two businesses). Needs Postgres on this machine.
//   npx tsx --test --test-force-exit experiments/vs11-isolation/catalogue-scale.test.ts
//   SCALE_OUT=/tmp/numbers.json writes the counts and times.
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import type { Website } from '@/lib/business-context'
import { heldRevision, revisions } from '@/lib/websites/approval'
import { listProductsAt, PAGE_SIZE } from '@/lib/websites/service'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DBS = { a: 'vs11_scale_a', b: 'vs11_scale_b' }, N = 1000, TECH = 200
const url = (db: string) => { const u = new URL(ADMIN); u.pathname = `/${db}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }

// Every question to the database is counted, and every row of WebsiteOffer that comes back.
const count = { queries: 0, offerRows: 0, offerPhotoRows: 0 }
function open(db: string) {
  const base = new PrismaClient({ datasources: { db: { url: url(db) } }, log: [{ emit: 'event', level: 'query' }] })
  base.$on('query', (e) => { if (!/^(BEGIN|COMMIT|ROLLBACK|SET |SHOW |DEALLOCATE)/i.test(e.query)) count.queries++ })
  const counted = base.$extends({ query: { websiteOffer: { async findMany({ args, query }) { const r = await query(args); count.offerRows += r.length; count.offerPhotoRows += r.filter((x) => 'imageKeys' in x).length; return r } } } })
  return { base, db: counted as unknown as PrismaClient }
}
let A: ReturnType<typeof open>, B: ReturnType<typeof open>
const site = (id: string) => ({ id, name: id, wholeCatalogue: false, whatsappNumber: '263770000000' }) as unknown as Website
type Opts = { q: string; page: number; showing: boolean; waiting?: boolean }
const list = (c: PrismaClient, siteId: string, o: Opts) => c.$transaction((tx) => listProductsAt(tx, site(siteId), siteId, o), { isolationLevel: 'RepeatableRead' })

// The made-up shop, in words: product n (1..1000) is "Piece n", with three photos of its own and three more on "style". On "style" it is "Style piece n", or "Linen special n" when n
// ends in 0; $20 + n; its own photo; on show unless n divides by 4; waiting for a yes when n divides by 25 (then not on show).
const pad = (n: number) => String(n).padStart(4, '0')
const styleOf = (n: number) => ({ title: n % 10 === 0 ? `Linen special ${n}` : `Style piece ${n}`, priceUsd: 20 + n, imageKeys: [`products/style-${pad(n)}.webp`, `products/style-${pad(n)}-b.webp`, `products/style-${pad(n)}-c.webp`], live: n % 4 !== 0 && n % 25 !== 0, needsApproval: n % 25 === 0 })
const techOf = (n: number) => ({ title: `Tech piece ${n}`, priceUsd: 500 + n, imageKeys: [`products/tech-${pad(n)}.webp`, `products/tech-${pad(n)}-b.webp`], live: true, needsApproval: false })
let ids: number[] = [] // ids[n - 1] is product n
const nOf = (id: number) => ids.indexOf(id) + 1

async function seed(c: PrismaClient, products: number, tech: number, label: string) {
  const category = (await c.category.create({ data: { name: 'Everything', slug: 'everything', published: true } })).id
  await c.website.createMany({ data: [{ id: 'style', name: `${label} Style` }, { id: 'tech', name: `${label} Tech` }] })
  await c.product.createMany({ data: Array.from({ length: products }, (_, i) => ({ itemNumber: `${label}-${pad(i + 1)}`, productName: `Piece ${i + 1}`, slug: `piece-${i + 1}`, published: true, publishedAt: new Date(), categoryId: category, openingQuantity: (i % 7) + 1, currentQuantity: (i % 7) + 1, sellingPriceUsd: 10 + (i % 50) })) })
  const made = (await c.product.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((p) => p.id)
  await c.productImage.createMany({ data: made.flatMap((id, i) => ['', '-b', '-c'].map((x, k) => ({ productId: id, imageKey: `products/own-${pad(i + 1)}${x}.webp`, sortOrder: k, isPrimary: k === 0 }))) })
  await c.websiteOffer.createMany({ data: [...made.map((id, i) => ({ websiteId: 'style', productId: id, ...styleOf(i + 1) })), ...made.slice(0, tech).map((id, i) => ({ websiteId: 'tech', productId: id, ...techOf(i + 1) }))] })
  await c.websiteOfferEvent.createMany({ data: made.flatMap((id, i) => ((i + 1) % 25 === 0 ? [{ websiteId: 'style', productId: id, kind: 'NEEDS_APPROVAL', reason: 'offer', by: 'helper', shown: (({ title, priceUsd, imageKeys }) => ({ title, priceUsd, imageKeys }))(styleOf(i + 1)) }] : [])) })
  return made
}

before(async () => {
  for (const d of Object.values(DBS)) {
    await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`); await admin(`CREATE DATABASE ${d}`)
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(d), DIRECT_URL: url(d) }, stdio: 'pipe' })
  }
  A = open(DBS.a); B = open(DBS.b)
  ids = await seed(A.base, N, TECH, 'A'); await seed(B.base, 3, 0, 'B')
  await A.base.$executeRawUnsafe('ANALYZE')
})
after(async () => { await A?.base.$disconnect(); await B?.base.$disconnect(); for (const d of Object.values(DBS)) await admin(`DROP DATABASE IF EXISTS ${d} WITH (FORCE)`) })

/** What a plain reading of the made-up shop says the list must be: newest product first. */
function expected(o: Opts) {
  const q = o.q.toLowerCase()
  const all = Array.from({ length: N }, (_, i) => N - i).filter((n) => {
    const s = styleOf(n)
    if (q && ![`piece ${n}`, `a-${pad(n)}`, s.title.toLowerCase()].some((t) => t.includes(q))) return false
    return (!o.showing || s.live) && (!o.waiting || s.needsApproval)
  })
  return { total: all.length, page: all.slice((o.page - 1) * PAGE_SIZE, o.page * PAGE_SIZE) }
}

const CASES: [string, Opts][] = [
  ['first page', { q: '', page: 1, showing: false }],
  ['middle page (10 of 20)', { q: '', page: 10, showing: false }],
  ['last page (20 of 20)', { q: '', page: 20, showing: false }],
  ['past the end (page 21)', { q: '', page: 21, showing: false }],
  ['search by the website\u2019s own title ("linen special")', { q: 'linen special', page: 1, showing: false }],
  ['search, second page of the title matches', { q: 'LINEN SPECIAL', page: 2, showing: false }],
  ['search by item number', { q: 'A-0999', page: 1, showing: false }],
  ['search by the product\u2019s name ("piece 77")', { q: 'piece 77', page: 1, showing: false }],
  ['only what is on show, first page', { q: '', page: 1, showing: true }],
  ['only what is on show, last page', { q: '', page: Math.ceil(720 / PAGE_SIZE), showing: true }],
  ['only what waits for a yes', { q: '', page: 1, showing: false, waiting: true }],
  ['search and on show together', { q: 'linen', page: 1, showing: true }],
  ['search that finds nothing', { q: 'no such thing', page: 1, showing: false }],
]
const numbers: Record<string, unknown> = {}

for (const [name, o] of CASES) test(`1,000 products, ${name}: exactly the right rows, total and details`, async () => {
  const want = expected(o)
  count.queries = count.offerRows = count.offerPhotoRows = 0
  const got = await list(A.db, 'style', o), asked = { ...count }
  const times: number[] = []
  for (let i = 0; i < 15; i++) { const t = performance.now(); await list(A.db, 'style', o); times.push(performance.now() - t) }
  times.sort((x, y) => x - y)
  numbers[name] = { rowsShown: got.products.length, total: got.total, databaseQuestions: asked.queries, offerRowsRead: asked.offerRows, offerRowsReadWithPhotos: asked.offerPhotoRows, medianMs: Math.round(times[7] * 10) / 10, slowestMs: Math.round(times[14] * 10) / 10 }
  assert.deepStrictEqual(got.products.map((p) => nOf(p.id)), want.page, 'the rows, newest first')
  assert.strictEqual(got.total, want.total, 'the total'); assert.strictEqual(got.waiting, N / 25, 'how many wait for a yes')
  for (const p of got.products) {
    const n = nOf(p.id), s = styleOf(n)
    assert.deepStrictEqual({ title: p.offer?.title, priceUsd: p.offer?.priceUsd, imageKeys: p.offer?.imageKeys, live: p.offer?.live, needsApproval: p.offer?.needsApproval }, s, `this website's own title, price, photos and state of product ${n}`)
    assert.strictEqual(p.stock, ((n - 1) % 7) + 1); assert.deepStrictEqual(p.start.imageKeys, ['', '-b', '-c'].map((x) => `products/own-${pad(n)}${x}.webp`), 'its own three photos, in order')
    assert.strictEqual(p.photoKeys.length, 6, 'three of its own and three of this website')
    assert.ok(p.seen, 'the value a yes carries'); assert.strictEqual(!!p.waiting, s.needsApproval, 'why it waits is given exactly for what waits')
  }
  // Only the page's own offers are read in full.
  assert.ok(asked.offerPhotoRows <= PAGE_SIZE, `offers read with photos: ${asked.offerPhotoRows} for ${got.products.length} rows shown`)
})

// ZP-984: every photo a customer's phone asks for is checked against this website's offers ("is this picture on show
// here?"). With 1,000 products and three photos each that is 3,000 keys on one website. Measured, not assumed.
test('1,000 products with three photos each: the check made for every photo request stays small', async () => {
  const find = (key: string) => A.base.websiteOffer.findFirst({ where: { websiteId: 'style', live: true, imageKeys: { has: key }, product: { published: true, slug: { not: null }, category: { is: { published: true } } } }, select: { productId: true } })
  const time = async (key: string) => { const t: number[] = []; for (let i = 0; i < 30; i++) { const a = performance.now(); await find(key); t.push(performance.now() - a) } t.sort((x, y) => x - y); return Math.round(t[15] * 100) / 100 }
  assert.ok(await find(`products/style-${pad(999)}-c.webp`), 'a photo of a product on show is found')
  assert.strictEqual(await find(`products/style-${pad(1000)}-c.webp`), null, 'a photo of a product that is not on show is not')
  assert.strictEqual(await find('products/tech-0001.webp'), null, 'a photo of the other website is not'); assert.strictEqual(await find('products/nobody.webp'), null)
  const plan = (await A.base.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN (ANALYZE, BUFFERS) SELECT "productId" FROM "WebsiteOffer" WHERE "websiteId" = 'style' AND live AND "imageKeys" @> ARRAY['products/nobody.webp'] LIMIT 1`)).map((r) => r['QUERY PLAN'])
  numbers['photo check (3,000 keys on the website)'] = { foundMs: await time(`products/style-${pad(999)}-c.webp`), worstCaseNotFoundMs: await time('products/nobody.webp'), plan: plan.filter((l) => /Scan|Execution|Buffers/.test(l)).map((l) => l.trim()) }
  assert.ok((numbers['photo check (3,000 keys on the website)'] as { worstCaseNotFoundMs: number }).worstCaseNotFoundMs < 20, 'well under a phone\u2019s patience')
})

test('the other website of the same business, and the other business, each see only their own', async () => {
  const tech = await list(A.db, 'tech', { q: '', page: 1, showing: false })
  assert.strictEqual(tech.total, N, 'every product can be offered there'); assert.strictEqual(tech.waiting, 0)
  const offered = await list(A.db, 'tech', { q: 'tech piece', page: 4, showing: false })
  assert.strictEqual(offered.total, TECH); assert.deepStrictEqual(offered.products.map((p) => nOf(p.id)), Array.from({ length: 50 }, (_, i) => 50 - i))
  for (const p of offered.products) assert.deepStrictEqual({ title: p.offer?.title, priceUsd: p.offer?.priceUsd, imageKeys: p.offer?.imageKeys }, (({ title, priceUsd, imageKeys }) => ({ title, priceUsd, imageKeys }))(techOf(nOf(p.id))))
  assert.strictEqual((await list(A.db, 'tech', { q: 'linen special', page: 1, showing: false })).total, 0, 'a title of the fashion website is not found on the other website')
  for (const p of tech.products) assert.strictEqual(p.offer, null, 'a product without an offer there shows none, never the other website\u2019s')
  const other = await list(B.db, 'style', { q: '', page: 1, showing: false })
  assert.strictEqual(other.total, 3); assert.ok(other.products.every((p) => p.itemNumber.startsWith('B-')), 'the second business lists only its own three')
  assert.strictEqual((await list(B.db, 'style', { q: 'A-0', page: 1, showing: false })).total, 0)
})

test('a yes that went stale: the value from the list no longer fits after another session changed the price or the photo', async () => {
  const row = (await list(A.db, 'style', { q: '', page: 1, showing: false, waiting: true })).products[0], id = row.id, where = { websiteId_productId: { websiteId: 'style', productId: id } }
  const held = () => A.base.$transaction((tx) => heldRevision(tx, 'style', id))
  assert.strictEqual((await held()).rev, row.seen, 'untouched: the value from the list is the one a yes is checked against')
  await A.base.websiteOffer.update({ where, data: { priceUsd: 999 } }); assert.notStrictEqual((await held()).rev, row.seen, 'price changed elsewhere')
  await A.base.websiteOffer.update({ where, data: { priceUsd: styleOf(nOf(id)).priceUsd, imageKeys: ['products/other.webp'] } }); assert.notStrictEqual((await held()).rev, row.seen, 'photo changed elsewhere')
  await A.base.websiteOffer.update({ where, data: { imageKeys: styleOf(nOf(id)).imageKeys } }); assert.strictEqual((await held()).rev, row.seen, 'put back: it fits again')
})

test('changes by another session while lists load: every list is one moment (rows, totals and the count of waiting agree)', async () => {
  // The writer moves "waiting" from one product to another in one transaction, and changes that product's price with it.
  // At every moment exactly 40 wait. A list that read its parts at different moments would count 39 or 41, or show a
  // waiting row without its reason's offer.
  const waitingNow = (await A.base.websiteOffer.findMany({ where: { websiteId: 'style', needsApproval: true }, select: { productId: true } })).map((o) => o.productId)
  const free = ids.filter((id) => !waitingNow.includes(id) && nOf(id) % 4 === 1).slice(0, 30)
  let stop = false, moves = 0
  const writer = (async () => { for (let i = 0; !stop; i++) { const from = waitingNow[i % waitingNow.length], to = free[i % free.length]
    await A.base.$transaction([A.base.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'style', productId: from } }, data: { needsApproval: false } }), A.base.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'style', productId: to } }, data: { needsApproval: true, live: false, priceUsd: 7000 + i } })])
    await A.base.$transaction([A.base.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'style', productId: from } }, data: { needsApproval: true } }), A.base.websiteOffer.update({ where: { websiteId_productId: { websiteId: 'style', productId: to } }, data: { needsApproval: false, live: true, priceUsd: styleOf(nOf(to)).priceUsd } })]); moves += 2 } })()
  try {
    for (let round = 0; round < 12; round++) {
      const lists = await Promise.all([1, 2, 3, 4].map(() => list(A.db, 'style', { q: '', page: 1, showing: false, waiting: true })))
      for (const l of lists) {
        assert.strictEqual(l.waiting, N / 25, 'the count of waiting'); assert.strictEqual(l.total, N / 25, 'the total of the waiting filter'); assert.strictEqual(l.products.length, N / 25)
        assert.ok(l.products.every((p) => p.offer?.needsApproval), 'every row shown as waiting has an offer that waits, read at the same moment')
        const again = await revisions(A.base, 'style', l.products.map((p) => p.id), new Map(l.products.map((p) => [p.id, p.offer!])))
        for (const p of l.products) assert.strictEqual(p.seen, again.get(p.id), 'the value a yes carries is made from the very offer the row shows')
      }
    }
  } finally { stop = true; await writer }
  assert.ok(moves > 10, `the writer really ran meanwhile (${moves} changes)`)
  numbers['concurrent changes'] = { listsRead: 48, changesMeanwhile: moves }
})

after(() => { if (process.env.SCALE_OUT) writeFileSync(process.env.SCALE_OUT, JSON.stringify(numbers, null, 2)); console.log(JSON.stringify(numbers)) })
void Prisma
