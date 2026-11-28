// ZP-1131: an ad can show on Facebook only or Instagram only, and 2 to 5 photos make a carousel. Pure.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { DEFAULT_TARGETING, parseTargeting } from '../src/lib/marketing/audiences'
import { buildCreativeParams, buildTargeting, WHATSAPP_LINK, type MetaAdSpec } from '../src/lib/marketing/connectors/meta-ads'

const spec = (o: Partial<MetaAdSpec> = {}): MetaAdSpec => ({
  id: 1, trackingTag: 't1', objective: 'TRAFFIC', headline: 'Navy dress', primaryText: 'Navy, always.', description: null,
  link: 'https://vyra.co.zw/p/navy?src=t1', imageUrl: 'https://vyra.co.zw/a.jpg', dailyBudgetCents: 300,
  startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: null, targeting: null, ...o,
})
const linkData = (s: MetaAdSpec) => JSON.parse(buildCreativeParams(s, 'page1', null).object_story_spec).link_data

describe('placement', () => {
  test('one platform is sent as publisher_platforms; both or none leaves automatic placement', () => {
    assert.deepStrictEqual(buildTargeting({ ...DEFAULT_TARGETING, platforms: ['INSTAGRAM'] }).publisher_platforms, ['instagram'])
    assert.deepStrictEqual(buildTargeting({ ...DEFAULT_TARGETING, platforms: ['FACEBOOK'] }).publisher_platforms, ['facebook'])
    assert.strictEqual(buildTargeting({ ...DEFAULT_TARGETING, platforms: ['FACEBOOK', 'INSTAGRAM'] }).publisher_platforms, undefined)
    assert.strictEqual(buildTargeting(DEFAULT_TARGETING).publisher_platforms, undefined)
  })
  test('a saved audience keeps its platforms, and an old one without them reads the same as before', () => {
    assert.deepStrictEqual(parseTargeting({ platforms: ['FACEBOOK', 'FACEBOOK'] }).platforms, ['FACEBOOK'])
    assert.ok(!('platforms' in parseTargeting({ ageMin: 20 })))
    assert.throws(() => parseTargeting({ platforms: ['TIKTOK'] }), /platforms/)
    assert.throws(() => parseTargeting({ platforms: [] }), /platforms/)
  })
})

describe('carousel', () => {
  test('one photo stays a single picture', () => {
    const d = linkData(spec())
    assert.strictEqual(d.picture, 'https://vyra.co.zw/a.jpg')
    assert.strictEqual(d.child_attachments, undefined)
  })
  test('two to five photos are cards with the same headline, link and button', () => {
    const urls = ['https://vyra.co.zw/a.jpg', 'https://vyra.co.zw/b.jpg', 'https://vyra.co.zw/c.jpg']
    const d = linkData(spec({ imageUrls: urls }))
    assert.strictEqual(d.picture, undefined)
    assert.deepStrictEqual(d.child_attachments.map((c: { picture: string }) => c.picture), urls)
    for (const c of d.child_attachments) {
      assert.strictEqual(c.link, 'https://vyra.co.zw/p/navy?src=t1')
      assert.strictEqual(c.name, 'Navy dress')
      assert.strictEqual(c.call_to_action.type, 'SHOP_NOW')
    }
  })
  test('a WhatsApp carousel sends every card to WhatsApp', () => {
    const d = linkData(spec({ objective: 'CLICK_TO_WHATSAPP', link: null, imageUrls: ['https://x/a.jpg', 'https://x/b.jpg'] }))
    assert.ok(d.child_attachments.every((c: { link: string; call_to_action: { type: string } }) => c.link === WHATSAPP_LINK && c.call_to_action.type === 'WHATSAPP_MESSAGE'))
  })
})
