// ZP-1120 (MM-15-AC1): a marketing record of another shop cannot be read, changed, deleted, listed, exported or run by
// a job, whatever path asks. The database client scopes every query on a shop-owned model (src/lib/db.ts).
// Against DATABASE_URL. Rows of "another shop" are made by moving rows this test creates with raw SQL (the scoped
// client refuses to), and removed the same way.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120-scope-secret-0123456789abcdef0123'

import prisma, { SHOP_SCOPED_MODELS, scopeArgs } from '../src/lib/db'
import { createContent, getContent, listContent, updateContent } from '../src/lib/marketing/content'
import { createContact, listContacts } from '../src/lib/marketing/contacts'
import { createPostsForContent } from '../src/lib/marketing/posts'
import { runDuePosts } from '../src/lib/marketing/publish'
import { WebsiteError } from '../src/lib/website/http'

const OTHER = 'another-shop'
const made = { content: [] as number[], contact: [] as number[], product: [] as number[] }

after(async () => {
  if (made.content.length) {
    await prisma.$executeRawUnsafe(`DELETE FROM "MarketingPost" WHERE "contentId" = ANY($1::int[])`, made.content)
    await prisma.$executeRawUnsafe(`DELETE FROM "MarketingContent" WHERE id = ANY($1::int[])`, made.content)
  }
  if (made.contact.length) {
    await prisma.$executeRawUnsafe(`DELETE FROM "MarketingConsent" WHERE "contactId" = ANY($1::int[])`, made.contact)
    await prisma.$executeRawUnsafe(`DELETE FROM "MarketingContact" WHERE id = ANY($1::int[])`, made.contact)
  }
  if (made.product.length) await prisma.$executeRawUnsafe(`DELETE FROM "Product" WHERE id = ANY($1::int[])`, made.product)
  await prisma.$disconnect()
})

describe('ZP-1120 MM-15-AC1: the database client keeps each shop to its own records', () => {
  test('every model with a shop column is scoped', () => {
    for (const m of ['MarketingSettings', 'MarketingChannel', 'MarketingCampaign', 'MarketingContent', 'MarketingPost', 'MarketingAuditLog', 'MarketingAudience', 'MarketingAd', 'MarketingContact', 'MarketingBroadcast', 'MarketingPartner', 'MarketingSaleAttribution', 'MarketingEnquiry']) {
      assert.ok(SHOP_SCOPED_MODELS.has(m), m)
    }
    // Multi-store: every business table is scoped now; only the sign-in and store tables are shared.
    assert.ok(SHOP_SCOPED_MODELS.has('Product') && SHOP_SCOPED_MODELS.has('Sale'), 'business tables are scoped')
    assert.ok(!SHOP_SCOPED_MODELS.has('User') && !SHOP_SCOPED_MODELS.has('Store') && !SHOP_SCOPED_MODELS.has('StoreMember'), 'shared tables are untouched')
  })

  test('reads, changes and deletes get the shop; creates are stamped; another shop or a move is refused', () => {
    assert.deepStrictEqual(scopeArgs('MarketingContent', 'findUnique', { where: { id: 5 } }, 'vyra'), { where: { id: 5, shopKey: 'vyra' } })
    assert.deepStrictEqual(scopeArgs('MarketingContent', 'findMany', undefined, 'vyra'), { where: { shopKey: 'vyra' } })
    assert.deepStrictEqual(scopeArgs('MarketingContent', 'deleteMany', { where: { id: { in: [1] } } }, 'vyra'), { where: { id: { in: [1] }, shopKey: 'vyra' } })
    assert.deepStrictEqual(scopeArgs('MarketingContent', 'findMany', { where: { shopKey: OTHER } }, 'vyra'), { where: { shopKey: 'vyra' } }, 'a caller cannot ask for another shop')
    assert.deepStrictEqual(scopeArgs('MarketingContent', 'create', { data: { title: 't' } }, 'vyra'), { data: { title: 't', shopKey: 'vyra' } })
    assert.deepStrictEqual(scopeArgs('MarketingContact', 'createMany', { data: [{ name: 'a' }] }, 'vyra'), { data: [{ name: 'a', shopKey: 'vyra' }] })
    assert.throws(() => scopeArgs('MarketingContent', 'create', { data: { title: 't', shopKey: OTHER } }, 'vyra'), /only be created for this shop/)
    assert.throws(() => scopeArgs('MarketingContent', 'update', { where: { id: 1 }, data: { shopKey: OTHER } }, 'vyra'), /cannot be moved/)
    assert.deepStrictEqual(scopeArgs('User', 'findMany', { where: { id: 1 } }, 'vyra'), { where: { id: 1 } })
  })

  test('content of another shop: not found by ID, not listed, not counted, not changed, not deleted', async () => {
    const mine = await createContent(prisma, { title: 'ZP1120SCOPE mine' }, 'zp1120scope')
    const theirs = await createContent(prisma, { title: 'ZP1120SCOPE theirs' }, 'zp1120scope')
    made.content.push(mine.id, theirs.id)
    await prisma.$executeRawUnsafe(`UPDATE "MarketingContent" SET "shopKey" = $1 WHERE id = $2`, OTHER, theirs.id)

    assert.strictEqual(await prisma.marketingContent.findUnique({ where: { id: theirs.id } }), null)
    assert.strictEqual(await getContent(prisma, theirs.id), null)
    const ids = (await listContent(prisma)).map((c) => c.id)
    assert.ok(ids.includes(mine.id) && !ids.includes(theirs.id))
    assert.strictEqual(await prisma.marketingContent.count({ where: { id: { in: [mine.id, theirs.id] } } }), 1)
    await assert.rejects(() => updateContent(prisma, theirs.id, { title: 'ZP1120SCOPE taken over' }, 'zp1120scope'), (e: unknown) => e instanceof WebsiteError && e.status === 404)
    assert.strictEqual((await prisma.marketingContent.deleteMany({ where: { id: theirs.id } })).count, 0)
    const raw = await prisma.$queryRawUnsafe<{ title: string }[]>(`SELECT title FROM "MarketingContent" WHERE id = $1`, theirs.id)
    assert.strictEqual(raw[0].title, 'ZP1120SCOPE theirs', 'their record is untouched')
  })

  test('Quick post reads: grouping by product and work inside a locked transaction see only this shop', async () => {
    const tag = Date.now()
    const p = await prisma.product.create({ data: { itemNumber: `ZP1120SCOPE-${tag}`, productName: 'ZP1120SCOPE piece', slug: `zp1120scope-${tag}`, sellingPriceUsd: 30, published: true, currentQuantity: 1 } })
    made.product.push(p.id)
    const theirs = await createContent(prisma, { title: 'ZP1120SCOPE quick theirs', productId: p.id }, 'zp1120scope')
    made.content.push(theirs.id)
    await prisma.$executeRawUnsafe(`UPDATE "MarketingContent" SET "shopKey" = $1 WHERE id = $2`, OTHER, theirs.id)
    // lastMarketed in quick-db.ts: when the piece was last marketed, by groupBy.
    assert.deepStrictEqual(await prisma.marketingContent.groupBy({ by: ['productId'], where: { productId: { in: [p.id] } }, _max: { createdAt: true } }), [])
    // quickSend's withPieceLock: an interactive transaction that takes an advisory lock with raw SQL, then works.
    const seen = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${1131}::int, ${p.id}::int)`
      return { count: await tx.marketingContent.count({ where: { productId: p.id } }), found: await tx.marketingContent.findFirst({ where: { id: theirs.id } }) }
    })
    assert.deepStrictEqual(seen, { count: 0, found: null })
    const mine = await prisma.$transaction(async (tx) => createContent(tx as never, { title: 'ZP1120SCOPE quick mine', productId: p.id }, 'zp1120scope'))
    made.content.push(mine.id)
    const raw = await prisma.$queryRawUnsafe<{ shopKey: string }[]>(`SELECT "shopKey" FROM "MarketingContent" WHERE id = $1`, mine.id)
    assert.strictEqual(raw[0].shopKey, 'vyra', 'a create inside the transaction is stamped with this shop')
  })

  test('a contact of another shop is not listed (so not exported) and its phone can be reused here', async () => {
    const theirs = await createContact(prisma, { name: 'ZP1120SCOPE other', phone: '+263770000119' }, 'zp1120scope')
    made.contact.push(theirs.id)
    await prisma.$executeRawUnsafe(`UPDATE "MarketingContact" SET "shopKey" = $1 WHERE id = $2`, OTHER, theirs.id)
    const listed = await listContacts(prisma, { q: 'ZP1120SCOPE' })
    assert.ok(!listed.contacts.some((c) => c.id === theirs.id))
    const mine = await createContact(prisma, { name: 'ZP1120SCOPE mine', phone: '+263770000119' }, 'zp1120scope')
    made.contact.push(mine.id)
    assert.notStrictEqual(mine.id, theirs.id)
  })

  test('the publishing job never picks up a due post of another shop', async () => {
    const c = await createContent(prisma, { title: 'ZP1120SCOPE job' }, 'zp1120scope')
    made.content.push(c.id)
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], 'zp1120scope')
    await prisma.$executeRawUnsafe(`UPDATE "MarketingPost" SET "shopKey" = $1, status = 'SCHEDULED', "scheduledFor" = now() - interval '1 hour' WHERE id = $2`, OTHER, p.id)
    const r = await runDuePosts(prisma, new Date(), { fetch: async () => { throw new Error('no network in tests') } })
    assert.ok(![...r.published, ...r.failed, ...r.uncertain, ...r.blocked.map((b) => b.postId)].includes(p.id))
    const raw = await prisma.$queryRawUnsafe<{ status: string }[]>(`SELECT status FROM "MarketingPost" WHERE id = $1`, p.id)
    assert.strictEqual(raw[0].status, 'SCHEDULED', 'untouched')
  })
})
