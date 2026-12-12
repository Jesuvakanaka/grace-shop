// ZP-1120 (MM-15-AC3): concurrent edits reject stale writes rather than silently overwrite.
// Against DATABASE_URL. Only touches rows it creates (names start with ZP1120), and puts the settings it changes back.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120-test-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { createContent, updateContent } from '../src/lib/marketing/content'
import { createPostsForContent, transitionPost, updatePost } from '../src/lib/marketing/posts'
import { createCampaign, updateCampaign } from '../src/lib/marketing/campaigns'
import { broadcastAction, createBroadcast, updateBroadcast } from '../src/lib/marketing/broadcasts'
import { createAd, updateAd } from '../src/lib/marketing/ads'
import { getSettings, updateSettings } from '../src/lib/marketing/settings'
import { assertActionFresh, requireRevision, STALE_MESSAGE, MISSING_REVISION_MESSAGE } from '../src/lib/marketing/revision'
import { WebsiteError } from '../src/lib/website/http'

const owner = { username: 'zp1120-rev', role: 'OWNER' as const }
const made = { content: [] as number[], campaign: [] as number[], broadcast: [] as number[], ad: [] as number[] }

const stale = (e: unknown) => e instanceof WebsiteError && e.status === 409 && e.message === STALE_MESSAGE && e.extra.stale === true

after(async () => {
  await prisma.marketingAd.deleteMany({ where: { id: { in: made.ad } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: made.broadcast } } })
  await prisma.marketingPost.deleteMany({ where: { contentId: { in: made.content } } })
  await prisma.marketingContent.deleteMany({ where: { id: { in: made.content } } })
  await prisma.marketingCampaign.deleteMany({ where: { id: { in: made.campaign } } })
  await prisma.$disconnect()
})

async function newContent() {
  const c = await createContent(prisma, { title: 'ZP1120 pinafore' }, owner.username)
  made.content.push(c.id)
  return c
}

describe('ZP-1120 MM-15-AC3: revision numbers', () => {
  test('the database raises the revision on every update, whoever writes', async () => {
    const c = await newContent()
    assert.strictEqual(c.revision, 1)
    await prisma.marketingContent.update({ where: { id: c.id }, data: { brief: 'written by a script' } })
    await prisma.marketingContent.updateMany({ where: { id: c.id }, data: { brief: 'and again' } })
    assert.strictEqual((await prisma.marketingContent.findUniqueOrThrow({ where: { id: c.id } })).revision, 3)
  })

  test('content: two screens open the same brief; the second save is refused and the first one is kept', async () => {
    const c = await newContent()
    const phone = await updateContent(prisma, c.id, { title: 'ZP1120 from the phone', revision: c.revision }, owner.username)
    assert.strictEqual(phone.revision, c.revision + 1)
    await assert.rejects(() => updateContent(prisma, c.id, { title: 'ZP1120 from the laptop', revision: c.revision }, owner.username), stale)
    assert.strictEqual((await prisma.marketingContent.findUniqueOrThrow({ where: { id: c.id } })).title, 'ZP1120 from the phone')
    const audits = await prisma.marketingAuditLog.count({ where: { entity: 'content', entityId: c.id, action: 'content.update' } })
    assert.strictEqual(audits, 1, 'a refused save writes no audit row')
  })

  test('post: an edit from an older copy is refused, and so is one made before someone else changed its status', async () => {
    const c = await newContent()
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], owner.username)
    const p1 = await updatePost(prisma, p.id, { text: 'ZP1120 first words', revision: p.revision }, owner)
    await assert.rejects(() => updatePost(prisma, p.id, { text: 'ZP1120 old copy', revision: p.revision }, owner), stale)
    // Approval is for exact words: a screen showing the old words cannot approve the new ones.
    await assert.rejects(() => assertActionFresh(prisma, 'post', p.id, { action: 'submit', revision: p.revision }), stale)
    await assertActionFresh(prisma, 'post', p.id, { action: 'submit', revision: p1.revision })
    const submitted = await transitionPost(prisma, p.id, 'submit', owner)
    assert.ok(submitted.revision > p1.revision, 'a status change raises the revision too')
    await assert.rejects(() => updatePost(prisma, p.id, { text: 'ZP1120 edited while it was being submitted', revision: p1.revision }, owner), stale)
    assert.strictEqual((await prisma.marketingPost.findUniqueOrThrow({ where: { id: p.id } })).text, 'ZP1120 first words')
  })

  test('campaign: a change to only the product list raises the revision, so an older form is refused', async () => {
    const camp = await createCampaign(prisma, { name: 'ZP1120 winter' }, owner.username)
    made.campaign.push(camp.id)
    const a = await updateCampaign(prisma, camp.id, { productIds: [], revision: camp.revision }, owner.username)
    assert.strictEqual(a.revision, camp.revision + 1)
    await assert.rejects(() => updateCampaign(prisma, camp.id, { name: 'ZP1120 old form', revision: camp.revision }, owner.username), stale)
    assert.strictEqual((await prisma.marketingCampaign.findUniqueOrThrow({ where: { id: camp.id } })).name, 'ZP1120 winter')
  })

  test('message: a stale edit is refused, and an approval from an older copy is refused before anything is frozen', async () => {
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1120 sale', text: 'New in' }, owner.username)
    made.broadcast.push(b.id)
    const b1 = await updateBroadcast(prisma, b.id, { text: 'New in this week', revision: b.revision }, owner)
    await assert.rejects(() => updateBroadcast(prisma, b.id, { text: 'Old words', revision: b.revision }, owner), stale)
    await assert.rejects(() => assertActionFresh(prisma, 'broadcast', b.id, { action: 'submit', revision: b.revision }), stale)
    await broadcastAction(prisma, b.id, 'submit', owner, { fetch: async () => { throw new Error('no network') } })
    assert.strictEqual((await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: b.id } })).text, 'New in this week')
    assert.ok(b1.revision > b.revision)
  })

  test('ad: a stale edit is refused', async () => {
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const ad = await createAd(prisma, { headline: 'ZP1120 new in', primaryText: 'Our pinafore is here.', dailyBudgetCents: 500, startsAt: start }, owner.username)
    made.ad.push(ad.id)
    await updateAd(prisma, ad.id, { headline: 'ZP1120 now in', revision: ad.revision }, owner)
    await assert.rejects(() => updateAd(prisma, ad.id, { headline: 'ZP1120 old copy', revision: ad.revision }, owner), stale)
    assert.strictEqual((await prisma.marketingAd.findUniqueOrThrow({ where: { id: ad.id } })).headline, 'ZP1120 now in')
  })

  test('settings: reading does not raise the revision; a form opened before another save is refused', async () => {
    const before = await getSettings(prisma)
    assert.strictEqual((await getSettings(prisma)).revision, before.revision, 'loading the settings changes nothing')
    try {
      const saved = await updateSettings(prisma, { weeklyPostTarget: before.weeklyPostTarget + 1, revision: before.revision }, owner.username)
      assert.strictEqual(saved.revision, before.revision + 1)
      await assert.rejects(() => updateSettings(prisma, { weeklyPostTarget: 0, revision: before.revision }, owner.username), stale)
      assert.strictEqual((await getSettings(prisma)).weeklyPostTarget, before.weeklyPostTarget + 1)
    } finally {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { weeklyPostTarget: before.weeklyPostTarget } })
    }
  })

  test('a screen must say which revision it edited; scripts may leave it out; a bad value is refused', async () => {
    assert.throws(() => requireRevision({ text: 'x' }), (e: unknown) => e instanceof WebsiteError && e.status === 400 && e.message === MISSING_REVISION_MESSAGE)
    requireRevision({ text: 'x', revision: 3 })
    const c = await newContent()
    await assert.rejects(() => updateContent(prisma, c.id, { title: 'x', revision: 0 }, owner.username), (e: unknown) => e instanceof WebsiteError && e.status === 400)
    await assert.rejects(() => updateContent(prisma, c.id, { title: 'x', revision: '1' }, owner.username), (e: unknown) => e instanceof WebsiteError && e.status === 400)
    const s = await updateContent(prisma, c.id, { title: 'ZP1120 by a script' }, owner.username)
    assert.strictEqual(s.title, 'ZP1120 by a script')
  })
})

describe('migration: marketing_revisions', () => {
  const SQL = fs.readFileSync(path.join(__dirname, '..', 'prisma', 'migrations', '20261129000000_marketing_revisions', 'migration.sql'), 'utf8')
  test('adds a defaulted revision and the trigger to the six edited tables', () => {
    for (const t of ['MarketingSettings', 'MarketingCampaign', 'MarketingContent', 'MarketingPost', 'MarketingBroadcast', 'MarketingAd']) {
      assert.match(SQL, new RegExp(`ALTER TABLE "${t}" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;`), t)
      assert.match(SQL, new RegExp(`CREATE TRIGGER marketing_revision BEFORE UPDATE ON "${t}" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision\\(\\);`), t)
    }
  })
  test('only adds: nothing is dropped, deleted, renamed or retyped (the rollback steps are comments)', () => {
    const code = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
    assert.doesNotMatch(code, /\bDROP\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bRENAME\b|ALTER COLUMN/i)
    assert.match(SQL, /-- Rollback/)
  })
  test('the trigger is installed in this database (a database made with db push would miss it)', async () => {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM pg_trigger WHERE tgname = 'marketing_revision'`
    assert.strictEqual(Number(rows[0].n), 6)
  })
})
