// ZP-1120 (MM-15-AC5): the activity screen says each row in plain words: no JSON, code names, status codes or arrows.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { describeActivity, type AuditRow } from '../src/lib/marketing/activity-words'

const row = (x: Partial<AuditRow>): AuditRow => ({ id: 1, actor: 'grace', action: 'post.edit', entity: 'post', entityId: 7, detail: {}, createdAt: '2026-11-28T21:00:00.000Z', ...x })
/** Every string the screen shows, joined. */
const strings = (x: unknown): string[] => typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(strings) : x && typeof x === 'object' ? Object.entries(x).filter(([k]) => k !== 'url').flatMap(([, y]) => strings(y)) : []
const flat = (v: ReturnType<typeof describeActivity>) => strings(v).join(' | ')
const CODE = /\{"|post\.edit|content\.update|FACEBOOK_PAGE|imageKeys|PUBLISHING|\bDRAFT\b|\bsystem\b|→/

describe('ZP-1120: activity rows in plain words', () => {
  test('a post edit: who, what, version, and the words before and after, with labels', () => {
    const v = describeActivity(row({ detail: { fields: ['text', 'imageKeys'], from: 'DRAFT', to: 'DRAFT', changes: { text: { from: 'Old words', to: 'New words' }, imageKeys: { from: ['a'], to: ['a', 'b'] } } }, revisionBefore: 2, revisionAfter: 3 }))
    assert.strictEqual(v.what, 'edited a post (number 7)')
    assert.strictEqual(v.version, 3)
    assert.strictEqual(v.status, null, 'Draft to Draft says nothing')
    assert.deepStrictEqual(v.changes, [{ label: 'Words', before: 'Old words', after: 'New words' }, { label: 'Photos', before: '1 photo', after: '2 photos' }])
    assert.deepStrictEqual(v.facts, [], 'nothing repeats the changes')
    assert.doesNotMatch(flat(v), CODE)
  })

  test('an automatic publish: a name for the system, the channel label, a named link', () => {
    const v = describeActivity(row({ actor: 'system', action: 'post.published', detail: { from: 'PUBLISHING', to: 'PUBLISHED', channel: 'FACEBOOK_PAGE', provider: { provider: 'FACEBOOK_PAGE', externalId: '1_2', externalUrl: 'https://www.facebook.com/1_2' } } }))
    assert.strictEqual(v.who, 'VYRA (automatic)')
    assert.strictEqual(v.what, 'published a post (number 7)')
    assert.strictEqual(v.status, 'Posting now to Published')
    assert.deepStrictEqual(v.facts, [{ label: 'Channel', value: 'Facebook Page' }])
    assert.deepStrictEqual(v.provider, { from: 'Facebook Page', id: '1_2', status: null, url: 'https://www.facebook.com/1_2', linkText: 'Open on Facebook Page' })
    assert.doesNotMatch(flat(v), CODE)
  })

  test('a link that is not https is never offered', () => {
    const v = describeActivity(row({ detail: { provider: { provider: 'FACEBOOK_PAGE', externalUrl: 'javascript:alert(1)' } } }))
    assert.strictEqual(v.provider?.url, null)
    assert.strictEqual(v.provider?.linkText, null)
  })

  test('money, switches, dates and lists are words; objects are never shown as JSON', () => {
    const v = describeActivity(row({ action: 'settings.update', entity: 'settings', entityId: 1, detail: { changes: { monthlySpendCapCents: { from: 0, to: 2500 }, liveEnabled: { from: false, to: true }, messageCostCents: { from: { SMS: 3 }, to: { SMS: 4 } }, audienceNotes: { from: [], to: ['Mothers'] } } } }))
    assert.deepStrictEqual(v.changes, [
      { label: 'Monthly spending limit', before: '$0.00', after: '$25.00' },
      { label: 'Live posting', before: 'Off', after: 'On' },
      { label: 'Message cost', before: 'Changed', after: 'Changed' },
      { label: 'Who buys', before: 'None', after: 'Mothers' },
    ])
    assert.strictEqual(v.what, 'changed the marketing settings (number 1)')
  })

  test('rows without changes get a short list of plain facts, never raw detail', () => {
    const v = describeActivity(row({ action: 'broadcast.send_run', entity: 'broadcast', detail: { sent: 12, failed: 1, skipped: 0, stoppedBecause: null, nested: { a: 1 } } }))
    assert.deepStrictEqual(v.facts, [{ label: 'Sent', value: '12' }, { label: 'Failed', value: '1' }, { label: 'Skipped', value: '0' }])
    assert.doesNotMatch(flat(v), CODE)
  })

  test('the reason is shown as given', () => {
    assert.strictEqual(describeActivity(row({ reason: 'The launch moved to Friday.' })).reason, 'The launch moved to Friday.')
  })
})
