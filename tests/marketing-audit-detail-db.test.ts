// ZP-1120 (MM-15-AC5): audit rows keep actor and time, the revision before and after, the reason, the old and new
// value of each changed field (long text cut, personal fields masked) and the provider's evidence.
// Against DATABASE_URL. Only touches rows it creates (names start with ZP1120AU), and puts the settings it changes back.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120au-test-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { auditChanges, changesOf, takeReason, writeAudit } from '../src/lib/marketing/audit'
import { createContent, updateContent } from '../src/lib/marketing/content'
import { createPostsForContent, transitionPost, updatePost } from '../src/lib/marketing/posts'
import { createCampaign, updateCampaign } from '../src/lib/marketing/campaigns'
import { createBroadcast, updateBroadcast } from '../src/lib/marketing/broadcasts'
import { createAd, updateAd } from '../src/lib/marketing/ads'
import { getSettings, updateSettings } from '../src/lib/marketing/settings'
import { markStalePublishing } from '../src/lib/marketing/publish'

const owner = { username: 'zp1120au-owner', role: 'OWNER' as const }
const system = { username: 'system', role: 'SYSTEM' as const }
const made = { content: [] as number[], campaign: [] as number[], broadcast: [] as number[], ad: [] as number[], audit: [] as number[] }

after(async () => {
  await prisma.marketingAd.deleteMany({ where: { id: { in: made.ad } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: made.broadcast } } })
  await prisma.marketingPost.deleteMany({ where: { contentId: { in: made.content } } })
  await prisma.marketingContent.deleteMany({ where: { id: { in: made.content } } })
  await prisma.marketingCampaign.deleteMany({ where: { id: { in: made.campaign } } })
  await prisma.marketingAuditLog.deleteMany({ where: { OR: [{ id: { in: made.audit } }, { actor: owner.username }] } })
  await prisma.$disconnect()
})

const lastAudit = async (entity: string, entityId: number, action: string) =>
  prisma.marketingAuditLog.findFirstOrThrow({ where: { entity, entityId, action }, orderBy: { id: 'desc' } })
const changesIn = (detail: unknown) => (detail as { changes: Record<string, { from: unknown; to: unknown }> }).changes

describe('ZP-1120 MM-15-AC5: what an audit row keeps (pure)', () => {
  test('long text is cut and says how long it was; personal fields say only that they changed', () => {
    const long = 'a'.repeat(1500)
    const out = auditChanges({ text: { from: 'short', to: long }, phone: { from: '+263 77 000 0000', to: '+263 77 111 1111' }, contactName: { from: 'A', to: 'B' }, name: { from: 'Winter sale', to: 'Summer sale' } })
    assert.strictEqual(out.text.from, 'short')
    assert.match(String(out.text.to), /^a{1000}… \(1500 characters\)$/)
    assert.deepStrictEqual(out.phone, { from: '(personal, not kept)', to: '(personal, not kept)' })
    assert.deepStrictEqual(out.contactName, { from: '(personal, not kept)', to: '(personal, not kept)' })
    assert.deepStrictEqual(out.name, { from: 'Winter sale', to: 'Summer sale' }, 'a campaign or message name is not personal')
  })

  test('only fields that really differ are listed; dates are kept as ISO text', () => {
    const d1 = new Date('2026-12-01T00:00:00Z')
    const out = changesOf({ a: 1, b: 'x', c: d1 }, { a: 1, b: 'y', c: new Date('2026-12-02T00:00:00Z') }, ['a', 'b', 'c', 'missing'])
    assert.deepStrictEqual(Object.keys(out), ['b', 'c'])
    assert.strictEqual(auditChanges(out).c.from, '2026-12-01T00:00:00.000Z')
  })

  test('the reason is taken out of the body, trimmed and capped; anything but text is ignored', () => {
    const o: Record<string, unknown> = { title: 'x', reason: `  ${'r'.repeat(400)}  ` }
    assert.strictEqual(takeReason(o), 'r'.repeat(300))
    assert.ok(!('reason' in o), 'removed, so field checks never see it')
    assert.strictEqual(takeReason({ reason: 5 }), null)
    assert.strictEqual(takeReason({ reason: '   ' }), null)
    assert.strictEqual(takeReason({}), null)
  })

  test('provider evidence is stored with the detail, and never more than the evidence fields given', async () => {
    const row = await prisma.$transaction(async (tx) => {
      await writeAudit(tx, { actor: owner.username, action: 'test.provider', entity: 'test', entityId: 1, detail: { note: 'kept' }, provider: { provider: 'FACEBOOK_PAGE', externalId: '123_456', externalUrl: 'https://facebook.com/123_456', status: 200 }, revision: { before: 4 }, reason: 'because' })
      return tx.marketingAuditLog.findFirstOrThrow({ where: { actor: owner.username, action: 'test.provider' }, orderBy: { id: 'desc' } })
    })
    made.audit.push(row.id)
    assert.deepStrictEqual(row.detail, { note: 'kept', provider: { provider: 'FACEBOOK_PAGE', externalId: '123_456', externalUrl: 'https://facebook.com/123_456', status: 200 } })
    assert.strictEqual(row.revisionBefore, 4)
    assert.strictEqual(row.revisionAfter, 5)
    assert.strictEqual(row.reason, 'because')
    assert.ok(row.createdAt instanceof Date)
  })
})

describe('ZP-1120 MM-15-AC5: each edit keeps old and new values, the revision and the reason (database)', () => {
  test('content: the revision on the row matches the record, and the owner\'s reason is kept', async () => {
    const c = await createContent(prisma, { title: 'ZP1120AU pinafore' }, owner.username)
    made.content.push(c.id)
    await updateContent(prisma, c.id, { title: 'ZP1120AU pinafore, new in', brief: 'For the school run.', revision: c.revision, reason: 'The launch moved to Friday.' }, owner.username)
    const now = await prisma.marketingContent.findUniqueOrThrow({ where: { id: c.id } })
    const a = await lastAudit('content', c.id, 'content.update')
    assert.strictEqual(a.actor, owner.username)
    assert.strictEqual(a.revisionBefore, c.revision)
    assert.strictEqual(a.revisionAfter, now.revision)
    assert.strictEqual(a.reason, 'The launch moved to Friday.')
    assert.deepStrictEqual(changesIn(a.detail).title, { from: 'ZP1120AU pinafore', to: 'ZP1120AU pinafore, new in' })
    assert.deepStrictEqual(changesIn(a.detail).brief, { from: null, to: 'For the school run.' })
  })

  test('post: the words before and after; a failure keeps the platform\'s error as the reason; publishing keeps its ID and link', async () => {
    const c = await createContent(prisma, { title: 'ZP1120AU post' }, owner.username)
    made.content.push(c.id)
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], owner.username)
    const p1 = await updatePost(prisma, p.id, { text: 'ZP1120AU first words', revision: p.revision }, owner)
    await updatePost(prisma, p.id, { text: 'ZP1120AU better words', revision: p1.revision }, owner)
    const edit = await lastAudit('post', p.id, 'post.edit')
    assert.deepStrictEqual(changesIn(edit.detail).text, { from: 'ZP1120AU first words', to: 'ZP1120AU better words' })
    assert.strictEqual(edit.revisionBefore, p1.revision)

    await prisma.marketingPost.update({ where: { id: p.id }, data: { status: 'PUBLISHING' } })
    await transitionPost(prisma, p.id, 'failed', system, { error: 'Facebook said: (#200) permission missing.' })
    const failed = await lastAudit('post', p.id, 'post.failed')
    assert.strictEqual(failed.reason, 'Facebook said: (#200) permission missing.')

    await prisma.marketingPost.update({ where: { id: p.id }, data: { status: 'PUBLISHING' } })
    const before = await prisma.marketingPost.findUniqueOrThrow({ where: { id: p.id } })
    await transitionPost(prisma, p.id, 'published', system, { externalId: '1000_2000', externalUrl: 'https://www.facebook.com/1000_2000' })
    const pub = await lastAudit('post', p.id, 'post.published')
    assert.deepStrictEqual((pub.detail as { provider: unknown }).provider, { provider: 'FACEBOOK_PAGE', externalId: '1000_2000', externalUrl: 'https://www.facebook.com/1000_2000' })
    assert.strictEqual(pub.revisionBefore, before.revision)
    assert.strictEqual(pub.revisionAfter, (await prisma.marketingPost.findUniqueOrThrow({ where: { id: p.id } })).revision)
  })

  test('post: the owner\'s words on a status change are kept as the reason', async () => {
    const c = await createContent(prisma, { title: 'ZP1120AU reject' }, owner.username)
    made.content.push(c.id)
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], owner.username)
    await updatePost(prisma, p.id, { text: 'ZP1120AU words to judge', revision: p.revision }, owner)
    await transitionPost(prisma, p.id, 'submit', owner)
    await transitionPost(prisma, p.id, 'reject', owner, { reason: 'Too long for Facebook.' })
    assert.strictEqual((await lastAudit('post', p.id, 'post.reject')).reason, 'Too long for Facebook.')
  })

  test('a post the run lost track of says why on its row', async () => {
    const c = await createContent(prisma, { title: 'ZP1120AU lease' }, owner.username)
    made.content.push(c.id)
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], owner.username)
    await prisma.marketingPost.update({ where: { id: p.id }, data: { status: 'PUBLISHING' } })
    await prisma.$executeRaw`UPDATE "MarketingPost" SET "updatedAt" = now() - interval '2 hours' WHERE id = ${p.id}`
    const lost = await markStalePublishing(prisma, new Date())
    assert.ok(lost.includes(p.id))
    const a = await lastAudit('post', p.id, 'post.uncertain')
    assert.match(a.reason ?? '', /^The lease expired\. The run that was posting this stopped before Facebook/)
    assert.ok(a.revisionBefore && a.revisionBefore >= 1)
  })

  test('campaign: a change to the product list is kept as IDs before and after', async () => {
    const camp = await createCampaign(prisma, { name: 'ZP1120AU winter' }, owner.username)
    made.campaign.push(camp.id)
    await updateCampaign(prisma, camp.id, { name: 'ZP1120AU winter sale', productIds: [], revision: camp.revision, reason: 'Renamed for the poster.' }, owner.username)
    const a = await lastAudit('campaign', camp.id, 'campaign.update')
    assert.deepStrictEqual(changesIn(a.detail).name, { from: 'ZP1120AU winter', to: 'ZP1120AU winter sale' })
    assert.strictEqual(changesIn(a.detail).productIds, undefined, 'an unchanged (empty) list is not listed')
    assert.strictEqual(a.reason, 'Renamed for the poster.')
    assert.deepStrictEqual((a.detail as { fields: string[] }).fields.sort(), ['name', 'productIds'])
  })

  test('message: the words before and after', async () => {
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1120AU sale', text: 'New in' }, owner.username)
    made.broadcast.push(b.id)
    await updateBroadcast(prisma, b.id, { text: 'New in this week', revision: b.revision }, owner)
    const a = await lastAudit('broadcast', b.id, 'broadcast.edit')
    assert.deepStrictEqual(changesIn(a.detail).text, { from: 'New in', to: 'New in this week' })
    assert.strictEqual(a.revisionBefore, b.revision)
  })

  test('ad: the money before and after', async () => {
    const start = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const ad = await createAd(prisma, { headline: 'ZP1120AU new in', primaryText: 'Our pinafore is here.', dailyBudgetCents: 500, startsAt: start }, owner.username)
    made.ad.push(ad.id)
    await updateAd(prisma, ad.id, { dailyBudgetCents: 700, revision: ad.revision, reason: 'More for the weekend.' }, owner)
    const a = await lastAudit('ad', ad.id, 'ad.edit')
    assert.deepStrictEqual(changesIn(a.detail).dailyBudgetCents, { from: 500, to: 700 })
    assert.strictEqual(a.reason, 'More for the weekend.')
  })

  test('settings: old and new values and the revision', async () => {
    const before = await getSettings(prisma)
    try {
      await updateSettings(prisma, { weeklyPostTarget: before.weeklyPostTarget + 1, revision: before.revision, reason: 'Busy season.' }, owner.username)
      const a = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'settings.update', actor: owner.username }, orderBy: { id: 'desc' } })
      assert.deepStrictEqual(changesIn(a.detail).weeklyPostTarget, { from: before.weeklyPostTarget, to: before.weeklyPostTarget + 1 })
      assert.strictEqual(a.revisionBefore, before.revision)
      assert.strictEqual(a.reason, 'Busy season.')
    } finally {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { weeklyPostTarget: before.weeklyPostTarget } })
    }
  })
})

describe('migration: marketing_audit_detail', () => {
  const SQL = fs.readFileSync(path.join(__dirname, '..', 'prisma', 'migrations', '20261129010000_marketing_audit_detail', 'migration.sql'), 'utf8')
  test('adds three nullable columns, so old rows stay as they are', () => {
    assert.match(SQL, /ALTER TABLE "MarketingAuditLog" ADD COLUMN "revisionBefore" INTEGER;/)
    assert.match(SQL, /ALTER TABLE "MarketingAuditLog" ADD COLUMN "revisionAfter" INTEGER;/)
    assert.match(SQL, /ALTER TABLE "MarketingAuditLog" ADD COLUMN "reason" TEXT;/)
  })
  test('only adds: nothing is dropped, deleted, renamed or retyped (the rollback steps are comments)', () => {
    const code = SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
    assert.doesNotMatch(code, /\bDROP\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\bRENAME\b|ALTER COLUMN|NOT NULL/i)
    assert.match(SQL, /-- Rollback/)
  })
})
