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
import { haltWords } from '../src/lib/marketing/halt-words'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmDialog } from '../src/components/ConfirmDialog'

const owner = { username: 'zp1120halt-owner', role: 'OWNER' as const }
const made = { content: [] as number[], broadcast: [] as number[], ad: [] as number[] }
let savedLive = false

before(async () => { savedLive = (await getSettings(prisma)).liveEnabled })
after(async () => {
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: savedLive } })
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
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: true } })
    const r = await haltAll(prisma, owner, null, { fetch: async () => { throw new Error('no network in tests') } })
    assert.strictEqual(r.halted, true)
    assert.strictEqual((await getSettings(prisma)).liveEnabled, false)
    assert.ok(r.pauseFailed.some((f) => f.id === ad.id))
    const adStop = r.pending.find((x) => x.kind === 'ad' && x.id === ad.id)
    assert.match(adStop?.todo ?? '', /Meta Ads Manager/)
    assert.strictEqual(r.pending.find((x) => x.kind === 'message' && x.id === b.id)?.todo, 'Sending stops before the next message. Nothing else to do.')
    const audit = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'marketing.halt', actor: owner.username }, orderBy: { id: 'desc' } })
    assert.strictEqual(audit.reason, 'The owner stopped all marketing.')
    assert.deepStrictEqual((audit.detail as { changes: unknown }).changes, { liveEnabled: { from: true, to: false } }, 'the real previous value')
    // The owner is never told everything stopped while an ad may still be spending.
    const words = haltWords(r)
    assert.strictEqual(words.allStopped, false)
    assert.doesNotMatch(words.done, /Everything is stopped/)
    assert.match(words.warning ?? '', /could not be paused and may still be spending money/)
  })
})

describe('ZP-1120 MM-15-AC6: what the owner is told after the press', () => {
  test('everything stopped is said only when nothing is pending and every pause went through', () => {
    assert.deepStrictEqual(haltWords({ pending: [], paused: [4, 5] }), { done: 'Live posting is off, so nothing new will be posted, sent or started. 2 ads paused. Everything is stopped.', warning: null, allStopped: true })
    assert.deepStrictEqual(haltWords({ pending: [{ kind: 'ad' }], paused: [], pauseFailed: [{ id: 7, error: 'x' }] }), {
      done: 'Live posting is off, so nothing new will be posted, sent or started. 1 thing still needs you: see "Still to stop" below.',
      warning: '1 ad could not be paused and may still be spending money. Pause it in the ad platform now.', allStopped: false,
    })
    const two = haltWords({ pending: [{ kind: 'ad' }, { kind: 'ad' }, { kind: 'post' }], paused: [1], pauseFailed: [{ id: 2, error: 'x' }, { id: 3, error: 'y' }] })
    assert.strictEqual(two.warning, '2 ads could not be paused and may still be spending money. Pause them in the ad platform now.')
    assert.match(two.done, /1 ad paused\. 3 things still need you/)
    assert.strictEqual(haltWords({ pending: [{ kind: 'message' }] }).allStopped, false)
  })

  test('the confirm dialog is a labelled, described dialog with 44px buttons', () => {
    const html = renderToStaticMarkup(createElement(ConfirmDialog, { open: true, title: 'Stop all marketing now?', message: 'This stops new posts.', confirmText: 'Stop all marketing', variant: 'danger', onConfirm: () => {}, onCancel: () => {} }))
    assert.match(html, /role="dialog"/)
    assert.match(html, /aria-modal="true"/)
    const label = html.match(/aria-labelledby="([^"]+)"/)?.[1]
    const desc = html.match(/aria-describedby="([^"]+)"/)?.[1]
    assert.ok(label && new RegExp(`id="${label}"[^>]*>Stop all marketing now\\?<`).test(html), html)
    assert.ok(desc && new RegExp(`id="${desc}"[^>]*>This stops new posts\\.<`).test(html), html)
    assert.strictEqual((html.match(/<button[^>]*min-h-\[44px\]/g) ?? []).length, 2)
    assert.strictEqual(renderToStaticMarkup(createElement(ConfirmDialog, { open: false, title: 't', message: 'm', onConfirm: () => {}, onCancel: () => {} })), '')
  })
})
