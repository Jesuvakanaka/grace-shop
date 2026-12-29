// ZP-991: prices and allowances of the three plans, as the offer and the VS10 criteria give them.
import assert from 'node:assert'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { storageBytes } from '../src/lib/storage/size'
import { fullness, isTier, limitsOf, MONTHS, priceUsd, TIERS, tierOn } from '../src/lib/plans/tiers'

test('all 24 prices, worked out by hand', () => {
  const want = { essential: [15, 42.75, 81, 153, 12, 33.75, 63, 126], plus: [30, 85.5, 162, 306, 24, 67.5, 126, 252], premium: [50, 142.5, 270, 510, 40, 112.5, 210, 420] }
  for (const { tier } of TIERS) assert.deepStrictEqual([false, true].flatMap((second) => MONTHS.map((m) => priceUsd(tier, m, second))), want[tier], tier)
  // The two examples of the criteria: two Plus websites, by the month and by the year.
  assert.strictEqual(priceUsd('plus', 1, false) + priceUsd('plus', 1, true), 54); assert.strictEqual(priceUsd('plus', 12, false) + priceUsd('plus', 12, true), 558)
})
test('allowances: a trial has 20 products, no plan has no limits, a smaller plan begins on its day', () => {
  const none = { tier: null, nextTier: null, nextFrom: null, trial: false } as const, later = { tier: 'plus', nextTier: 'essential', nextFrom: '2027-02-01', trial: false } as const
  assert.strictEqual(limitsOf(none, '2027-01-01').products, null); assert.ok(limitsOf(none, '2027-01-01').designs.includes('immersive'))
  assert.deepStrictEqual([limitsOf({ ...none, trial: true }, '2027-01-01').products, limitsOf({ ...none, tier: 'premium', trial: true }, '2027-01-01').products], [20, 20])
  assert.deepStrictEqual(['2027-01-31', '2027-02-01'].map((d) => limitsOf(later, d).products), [500, 150]); assert.strictEqual(tierOn(later, '2027-03-01'), 'essential')
  assert.deepStrictEqual(TIERS.map((t) => [t.limits.products, t.limits.storageGb, t.limits.visits, t.limits.people, t.limits.designs.includes('immersive')]), [[150, 5, 5000, 1, false], [500, 15, 15000, 3, true], [1500, 30, 30000, 5, true]])
  assert.ok(!isTier('gold') && !isTier('toString') && !isTier(null))
})
test('warnings at 70% and 90%', () => {
  assert.deepStrictEqual([104, 105, 134, 135, 149, 150, 151].map((used) => fullness({ used, limit: 150 })), ['fine', 'filling', 'filling', 'almost', 'almost', 'full', 'full'])
})
test('storage: every file of the folder or bucket, and an empty one is nothing', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'size-')); writeFileSync(path.join(dir, 'a'), 'x'.repeat(1000)); writeFileSync(path.join(dir, 'b'), 'x'.repeat(24))
  assert.strictEqual(await storageBytes({ GRACE_IMAGE_DIR: dir }), 1024); assert.strictEqual(await storageBytes({ GRACE_IMAGE_DIR: path.join(dir, 'none') }), 0)
  let asked = ''; const client = { bucket: (name: string) => { asked = name; return { getFiles: async () => [[{ metadata: { size: '5' } }, { metadata: { size: 7 } }]] as [{ metadata: { size: string | number } }[]] } } }
  assert.strictEqual(await storageBytes({ GRACE_IMAGE_STORAGE: 'gcs', GRACE_IMAGE_BUCKET: 'made-up' }, client), 12); assert.strictEqual(asked, 'made-up')
})
