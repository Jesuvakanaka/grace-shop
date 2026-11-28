// ZP-1120 (MM-15-AC6): the owner can halt everything and see what still has to stop on a platform.
// Against DATABASE_URL. Only touches rows it creates (names start with ZP1120HALT), and puts the live switch back.
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120-halt-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { haltAll, pendingStops } from '../src/lib/marketing/halt'
import { createContent } from '../src/lib/marketing/content'
import { createPostsForContent } from '../src/lib/marketing/posts'
import { createBroadcast } from '../src/lib/marketing/broadcasts'
import { createAd } from '../src/lib/marketing/ads'
import { getSettings } from '../src/lib/marketing/settings'

const owner = { username: 'zp1120halt-owner', role: 'OWNER' as const }
const made = { content: [] as number[], broadcast: [] as number[], ad: [] as number[] }
let savedLive = false

before(async () => { savedLive = (await getSettings(prisma)).liveEnabled })
after(async () => {
  await prisma.marketingSettings.update({ where: { id: 1 }, data: { liveEnabled: savedLive } })
  await prisma.marketingAd.deleteMany({ where: { id: { in: made.ad } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: made.broadcast } } })
  await prisma.marketingPost.deleteMany({ where: { contentId: { in: made.content } } })
  await prisma.marketingContent.deleteMany({ where: { id: { in: made.content } } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: owner.username } })
  await prisma.$disconnect()
})

describe('ZP-1120 MM-15-AC6: halt and pending provider stops', () => {
  test('a running ad, a message being sent, a post being posted and an unsure post are listed, each with what to do', async () => {
    const c = await createContent(prisma, { title: 'ZP1120HALT post' }, owner.username)
    made.content.push(c.id)
    const [p, q] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE', 'TELEGRAM'], owner.username)
    await prisma.marketingPost.update({ where: { id: p.id }, data: { status: 'PUBLISHING' } })
    await prisma.marketingPost.update({ where: { id: q.id }, data: { status: 'UNCERTAIN' } })
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1120HALT sale', text: 'New in' }, owner.username)
    made.broadcast.push(b.id)
    await prisma.marketingBroadcast.update({ where: { id: b.id }, data: { status: 'SENDING' } })
    const ad = await createAd(prisma, { headline: 'ZP1120HALT new in', primaryText: 'Our pinafore is here.', dailyBudgetCents: 500, startsAt: new Date(Date.now() + 86_400_000).toISOString() }, owner.username)
    made.ad.push(ad.id)
    await prisma.marketingAd.update({ where: { id: ad.id }, data: { status: 'ACTIVE' } })

    const before = await pendingStops(prisma)
    const mine = (s: typeof before) => s.pending.filter((x) => (x.kind === 'ad' && x.id === ad.id) || (x.kind === 'message' && x.id === b.id) || (x.kind === 'post' && (x.id === p.id || x.id === q.id)))
    assert.deepStrictEqual(mine(before).map((x) => `${x.kind} ${x.state}`), [
      'ad Still running and spending money.',
      'message Being sent.',
      'post Being posted right now. It may still go out.',
      'post Not sure whether it went out.',
    ])
    for (const x of mine(before)) {
      assert.ok(x.todo.length > 10 && x.href.startsWith('/marketing/'), JSON.stringify(x))
      assert.doesNotMatch(`${x.name} ${x.state} ${x.todo}`, /FACEBOOK_PAGE|PUBLISHING|UNCERTAIN|ACTIVE|SENDING|\{/)
    }
    assert.deepStrictEqual(mine(before).filter((x) => x.kind === 'post').map((x) => x.name), ['ZP1120HALT post on Facebook Page', 'ZP1120HALT post on Telegram channel'])

    // This ad's account is not connected, so the platform cannot be asked: the stop stays pending, and says where to do it.
    const r = await haltAll(prisma, owner, null, { fetch: async () => { throw new Error('no network in tests') } })
    assert.strictEqual(r.halted, true)
    assert.strictEqual((await getSettings(prisma)).liveEnabled, false)
    assert.ok(r.pauseFailed.some((f) => f.id === ad.id))
    const adStop = r.pending.find((x) => x.kind === 'ad' && x.id === ad.id)
    assert.match(adStop?.todo ?? '', /Meta Ads Manager/)
    assert.strictEqual(r.pending.find((x) => x.kind === 'message' && x.id === b.id)?.todo, 'Sending stops before the next message. Nothing else to do.')
    const audit = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'marketing.halt', actor: owner.username }, orderBy: { id: 'desc' } })
    assert.strictEqual(audit.reason, 'The owner stopped all marketing.')
  })
})
