// Show only Quick post: which Marketing screens stay, the setting saves and is undone, and the status reports it.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import { QUICK_ONLY_TABS, quickOnlyAllows } from '../src/lib/marketing/quick-only'
import { getSettings, updateSettings } from '../src/lib/marketing/settings'
import { getHubStatus } from '../src/lib/marketing/status'

describe('quickOnlyAllows', () => {
  test('keeps Quick post and the screens it needs', () => {
    for (const p of ['/marketing/quick', '/marketing/quick/', '/marketing/quick/connections', '/marketing/approvals', '/marketing/ads', '/marketing/settings', '/marketing/channels', '/marketing/content/12']) {
      assert.strictEqual(quickOnlyAllows(p), true, p)
    }
  })
  test('hides everything else, including the content list and new content', () => {
    for (const p of ['/marketing', '/marketing/', '/marketing/campaigns', '/marketing/campaigns/3', '/marketing/content', '/marketing/content/new', '/marketing/results', '/marketing/audiences', '/marketing/enquiries/4', '/marketing/contacts', '/marketing/messages', '/marketing/partners', '/marketing/activity', '/marketing/follow-ups', '/marketing/quickly', '/marketing/adsx']) {
      assert.strictEqual(quickOnlyAllows(p), false, p)
    }
  })
  test('every tab is a screen it allows, Quick post first, the setting reachable', () => {
    assert.strictEqual(QUICK_ONLY_TABS[0], '/marketing/quick')
    assert.ok(QUICK_ONLY_TABS.includes('/marketing/settings'))
    for (const t of QUICK_ONLY_TABS) assert.ok(quickOnlyAllows(t), t)
  })
})

describe('the Show only Quick post setting', () => {
  let saved: boolean | null = null
  after(async () => {
    if (saved !== null) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { quickPostOnly: saved } })
    await prisma.marketingAuditLog.deleteMany({ where: { actor: 'quick-only-test' } })
    await prisma.$disconnect()
  })
  test('is off by default, turns on and off, is audited, and shows in the hub status', async () => {
    const before = await getSettings(prisma)
    saved = before.quickPostOnly
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { quickPostOnly: false } })
    assert.strictEqual((await getHubStatus(prisma, {})).quickPostOnly, false)

    let s = await getSettings(prisma)
    s = await updateSettings(prisma, { quickPostOnly: true, revision: s.revision }, 'quick-only-test')
    assert.strictEqual(s.quickPostOnly, true)
    assert.strictEqual((await getHubStatus(prisma, {})).quickPostOnly, true)
    const log = await prisma.marketingAuditLog.findFirst({ where: { actor: 'quick-only-test', action: 'settings.update' }, orderBy: { id: 'desc' } })
    assert.deepStrictEqual((log?.detail as Record<string, unknown>).quickPostOnly, { from: false, to: true })

    s = await updateSettings(prisma, { quickPostOnly: false, revision: s.revision }, 'quick-only-test')
    assert.strictEqual(s.quickPostOnly, false)
    assert.strictEqual((await getHubStatus(prisma, {})).quickPostOnly, false)
  })
  test('refuses a value that is not on or off', async () => {
    const s = await getSettings(prisma)
    await assert.rejects(updateSettings(prisma, { quickPostOnly: 'yes', revision: s.revision }, 'quick-only-test'), /Show only Quick post/)
  })
})
