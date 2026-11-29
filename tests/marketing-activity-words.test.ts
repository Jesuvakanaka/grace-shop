// ZP-1120 (MM-15-AC5): the activity screen says each row in plain words: no JSON, code names, enum values, platform IDs,
// bare record numbers or arrows. The sweeps take every action the writers use and every enum value they can store.
// The last part reads record names from DATABASE_URL and only touches rows it creates (titles start with ZP1120AW).
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../src/lib/db'
import { describeActivity, type ActivityNames, type AuditRow } from '../src/lib/marketing/activity-words'
import { activityNames } from '../src/lib/marketing/activity-names'
import { CHANNELS } from '../src/lib/marketing/channels'
import { POST_STATUSES } from '../src/lib/marketing/state'
import { AD_OBJECTIVES, AD_STATUSES } from '../src/lib/marketing/ad-state'
import { BROADCAST_STATUSES } from '../src/lib/marketing/broadcast-state'
import { BROADCAST_PURPOSES } from '../src/lib/marketing/broadcasts'
import { createContent } from '../src/lib/marketing/content'
import { createPostsForContent } from '../src/lib/marketing/posts'

const row = (x: Partial<AuditRow>): AuditRow => ({ id: 1, actor: 'grace', action: 'post.edit', entity: 'post', entityId: 7, detail: {}, createdAt: '2026-11-28T21:00:00.000Z', ...x })
/** Every string the screen shows (the link address aside). */
const strings = (x: unknown): string[] => typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(strings) : x && typeof x === 'object' ? Object.entries(x).filter(([k]) => k !== 'url').flatMap(([, y]) => strings(y)) : []
const shown = (v: ReturnType<typeof describeActivity>) => strings(v).join(' | ')
const CODE = /\{"|\b[a-z]+\.[a-z_]+\b|[A-Z]{2,}_[A-Z_]+|imageKeys|\bsystem\b|→|\(number \d+\)/

/** Every action the writers use, read from the source, so a new one fails here until it has words. */
function writerActions(): { action: string; entity: string }[] {
  const out = new Map<string, string>()
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []))
  for (const f of [...walk(path.join(__dirname, '..', 'src', 'lib', 'marketing')), path.join(__dirname, '..', 'src', 'lib', 'products', 'capture.ts')]) {
    const src = fs.readFileSync(f, 'utf8')
    for (const m of src.matchAll(/'([a-z]+\.[a-z_]+)'[^\n]{0,80}?entity: '([a-z]+)'/g)) out.set(m[1], m[2])
    for (const m of src.matchAll(/action: `([a-z]+)\.\$\{[^}]+\}`, entity: '([a-z]+)'/g)) out.set(`${m[1]}.*`, m[2])
  }
  return [...out].map(([action, entity]) => ({ action, entity }))
}
const ACTIONS_FOR: Record<string, readonly string[]> = {
  'post.*': ['submit', 'approve', 'reject', 'schedule', 'unschedule', 'publish', 'retry', 'start', 'share', 'cancel', 'published', 'failed', 'uncertain', 'confirm_published', 'confirm_not_published'],
  'ad.*': ['submit', 'approve', 'reject', 'create_on_platform', 'start', 'pause', 'cancel'],
  'broadcast.*': ['submit', 'approve', 'reject', 'cancel', 'start'],
  'followup.*': ['done', 'skip'], // ZP-1128
}

/** A code that is also part of its own channel's name ("X (Twitter)", "Text messages (SMS)") is a word there. */
const partOfLabel = (v: string) => CHANNELS.some((c) => c.kind === v && new RegExp(`\\b${v}\\b`).test(c.label))

describe('ZP-1120: activity rows in plain words', () => {
  test('every action a writer uses reads as a sentence with the record in the right place', () => {
    const actions = writerActions()
    assert.ok(actions.length >= 55, `${actions.length} actions found`)
    const bad: string[] = []
    for (const { action, entity } of actions) {
      const list = action.endsWith('.*') ? ACTIONS_FOR[action].map((a) => action.replace('*', a)) : [action]
      for (const a of list) {
        const v = describeActivity(row({ action: a, entity, entityId: 5, detail: {} }), { post: { 5: '“Pinafore launch” on Facebook Page' }, ad: { 5: 'New in' }, broadcast: { 5: 'Friday sale' }, campaign: { 5: 'Winter' }, content: { 5: 'Pinafore launch' }, channel: { 5: 'Facebook Page' }, product: { 5: 'Denim pinafore' }, audience: { 5: 'Mothers' }, partner: { 5: 'Rudo' } })
        if (CODE.test(shown(v)) || /\{thing\}/.test(v.what) || /^(a|an|the) /.test(v.what)) bad.push(`${a}: ${v.what}`)
      }
    }
    assert.deepStrictEqual(bad, [])
  })

  test('no enum value the writers can store is shown as a code', () => {
    const values = [...CHANNELS.map((c) => c.kind), ...POST_STATUSES, ...AD_STATUSES, ...AD_OBJECTIVES, ...BROADCAST_STATUSES, ...BROADCAST_PURPOSES]
    const bad: string[] = []
    for (const v of values) {
      for (const key of ['channel', 'channelKind', 'kind', 'status', 'objective', 'purpose', 'mode']) {
        const view = describeActivity(row({ action: 'ad.create', entity: 'ad', detail: { [key]: v } }))
        const text = shown(view)
        if (new RegExp(`\\b${v}\\b`).test(text) && !partOfLabel(v)) bad.push(`${key}=${v}: ${text}`)
      }
      const changed = describeActivity(row({ detail: { changes: { status: { from: v, to: v } } } }))
      if (new RegExp(`\\b${v}\\b`).test(shown(changed)) && !partOfLabel(v)) bad.push(`change ${v}`)
    }
    assert.deepStrictEqual(bad, [])
  })

  test('a post edit: who, what, version, and the words before and after, with labels', () => {
    const v = describeActivity(row({ detail: { fields: ['text', 'imageKeys'], from: 'DRAFT', to: 'DRAFT', changes: { text: { from: 'Old words', to: 'New words' }, imageKeys: { from: ['a'], to: ['a', 'b'] } } }, revisionBefore: 2, revisionAfter: 3 }), { post: { 7: '“Pinafore launch” on Facebook Page' } })
    assert.strictEqual(v.what, 'edited the post “Pinafore launch” on Facebook Page')
    assert.strictEqual(v.version, 3)
    assert.strictEqual(v.status, null, 'Draft to Draft says nothing')
    assert.deepStrictEqual(v.changes, [{ label: 'Words', before: 'Old words', after: 'New words' }, { label: 'Photos', before: '1 photo', after: '2 photos' }])
    assert.deepStrictEqual(v.facts, [], 'nothing repeats the changes')
  })

  test('word order: the record sits where English puts it', () => {
    assert.strictEqual(describeActivity(row({ action: 'broadcast.submit', entity: 'broadcast' })).what, 'sent a message for approval')
    assert.strictEqual(describeActivity(row({ action: 'ad.created', entity: 'ad', actor: 'system' }), { ad: { 7: 'New in' } }).what, 'made the ad “New in” on the platform, paused')
    assert.strictEqual(describeActivity(row({ action: 'post.uncertain', actor: 'system' })).what, 'could not tell whether a post went out')
    assert.strictEqual(describeActivity(row({ action: 'settings.update', entity: 'settings', entityId: 1 })).what, 'changed the marketing settings')
  })

  test('a created record is named once: its title is not repeated as a fact', () => {
    const v = describeActivity(row({ action: 'content.create', entity: 'content', entityId: 7, detail: { title: 'Denim pinafore' } }), { content: { 7: 'Denim pinafore' } })
    assert.strictEqual(v.what, 'created the content “Denim pinafore”')
    assert.deepStrictEqual(v.facts, [])
    assert.deepStrictEqual(describeActivity(row({ action: 'content.create', entity: 'content', entityId: 8, detail: { title: 'Old title' } }), { content: { 8: 'New title' } }).facts, [{ label: 'Title', value: 'Old title' }])
  })

  test('the ad made on the platform: "ad number", no switch codes, no platform IDs', () => {
    const v = describeActivity(row({ actor: 'system', action: 'ad.created', entity: 'ad', detail: { adId: 'A1', paused: true, platform: 'Meta', campaignId: 'C1', adSetId: 'S1', creativeId: 'R1', provider: { provider: 'META_ADS', externalId: 'A1', status: 'paused' } } }))
    assert.deepStrictEqual(v.facts, [{ label: 'Platform', value: 'Meta' }])
    assert.strictEqual(v.provider?.idLabel, 'ad number')
    assert.strictEqual(v.provider?.status, 'Paused')
    assert.doesNotMatch(shown(v), /\bOn\b|C1|S1|R1/)
  })

  test('record numbers become names; an unnamed one is left out; channel codes and error codes are not shown', () => {
    const names: ActivityNames = { content: { 1451: 'Pinafore launch' }, product: { 4: 'Denim pinafore', 9: 'Pink dress' } }
    const created = describeActivity(row({ action: 'post.create', detail: { channel: 'FACEBOOK_PAGE', contentId: 1451 } }), names)
    assert.deepStrictEqual(created.facts, [{ label: 'Channel', value: 'Facebook Page' }, { label: 'Content', value: 'Pinafore launch' }])
    assert.deepStrictEqual(describeActivity(row({ action: 'post.create', detail: { contentId: 999 } })).facts, [])
    const camp = describeActivity(row({ action: 'campaign.update', entity: 'campaign', detail: { changes: { productIds: { from: [4], to: [4, 9] } } } }), names)
    assert.deepStrictEqual(camp.changes, [{ label: 'Products', before: 'Denim pinafore', after: 'Denim pinafore, Pink dress' }])
    const ch = describeActivity(row({ action: 'channel.error', entity: 'channel', detail: { kind: 'X', code: 401 } }))
    assert.deepStrictEqual(ch.facts, [{ label: 'Channel', value: 'X (Twitter)' }])
  })

  test('a link that is not https is never offered', () => {
    const v = describeActivity(row({ detail: { provider: { provider: 'FACEBOOK_PAGE', externalUrl: 'javascript:alert(1)' } } }))
    assert.strictEqual(v.provider?.url, null)
    assert.strictEqual(v.provider?.linkText, null)
  })

  test('money, switches and lists are words; objects are never shown as JSON', () => {
    const v = describeActivity(row({ action: 'settings.update', entity: 'settings', entityId: 1, detail: { changes: { monthlySpendCapCents: { from: 0, to: 2500 }, liveEnabled: { from: false, to: true }, messageCostCents: { from: { SMS: 3 }, to: { SMS: 4 } }, audienceNotes: { from: [], to: ['Mothers'] } } } }))
    assert.deepStrictEqual(v.changes, [
      { label: 'Monthly spending limit', before: '$0.00', after: '$25.00' },
      { label: 'Live posting', before: 'Off', after: 'On' },
      { label: 'Message cost', before: 'Changed', after: 'Changed' },
      { label: 'Who buys', before: 'None', after: 'Mothers' },
    ])
  })
})

describe('ZP-1120: record names come from the database (DATABASE_URL)', () => {
  const made: number[] = []
  after(async () => {
    await prisma.marketingPost.deleteMany({ where: { contentId: { in: made } } })
    await prisma.marketingContent.deleteMany({ where: { id: { in: made } } })
    await prisma.$disconnect()
  })
  test('posts are named by their content title and channel; content by its title', async () => {
    const c = await createContent(prisma, { title: 'ZP1120AW pinafore' }, 'zp1120aw')
    made.push(c.id)
    const [p] = await createPostsForContent(prisma, c.id, ['FACEBOOK_PAGE'], 'zp1120aw')
    const names = await activityNames(prisma, [{ entity: 'post', entityId: p.id, detail: { contentId: c.id } }, { entity: 'settings', entityId: 1, detail: {} }])
    assert.strictEqual(names.post?.[p.id], '“ZP1120AW pinafore” on Facebook Page')
    assert.strictEqual(names.content?.[c.id], 'ZP1120AW pinafore')
  })
})
