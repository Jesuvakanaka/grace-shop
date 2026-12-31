// ZP-975: a saved database names its photos and videos by folder and name. A file of the same name in another folder is not that
// file (review of checkpoint 06). The whole restore, with real databases, is in experiments/vs11-isolation/recovery.ts.
import assert from 'node:assert'
import { test } from 'node:test'
import { keysIn, keysInDump, notThere } from '../server/backup-references'

const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32)

test('each way of naming a file gives its full key', () => {
  assert.deepStrictEqual(keysIn(`1\tproducts/${A}.webp`), [`products/${A}.webp`])
  assert.deepStrictEqual(keysIn(`1\tvideos/${A}.mp4\tvideos/${B}.webp`), [`videos/${A}.mp4`, `videos/${B}.webp`])
  assert.deepStrictEqual(keysIn(`7\tDress\t/api/images/${A}.webp`), [`products/${A}.webp`])
  assert.deepStrictEqual(keysIn(`{"src":"/api/videos/${A}.mp4","poster":"/api/videos/${B}.webp"}`), [`videos/${A}.mp4`, `videos/${B}.webp`])
  assert.deepStrictEqual(keysIn(`{"src":"/api/videos/public/${A}.mp4","poster":"/api/videos/public/${B}.webp"}`), [`videos/${A}.mp4`, `videos/${B}.webp`])
  assert.deepStrictEqual(keysIn(`{${JSON.stringify(`products/${A}.webp`)},${JSON.stringify(`products/${B}.webp`)}}`), [`products/${A}.webp`, `products/${B}.webp`])
})

test('what is not a reference gives nothing', () => {
  assert.deepStrictEqual(keysIn(`${A}.webp`), [], 'a name with no folder')
  assert.deepStrictEqual(keysIn(`products/${A}.mp4`), [], 'no video lives with the product photos')
  assert.deepStrictEqual(keysIn(`/api/images/${A}.mp4 products/${A}.webpx products/${A.slice(1)}.webp products/${A.toUpperCase()}.webp`), [])
  assert.deepStrictEqual(keysIn(`videos/uploads/${A}/0.part`), [], 'a piece of a video still being sent')
})

test('the same name in two folders is two files', () => {
  assert.deepStrictEqual(keysIn(`/api/images/${A}.webp /api/videos/public/${A}.webp`), [`products/${A}.webp`, `videos/${A}.webp`])
  // The product photo is named; only a file of its name among the videos exists, in the backup and in the storage.
  assert.deepStrictEqual(notThere([`products/${A}.webp`], [`videos/${A}.webp`], new Set([`videos/${A}.webp`])), [`products/${A}.webp`])
  // The other way round.
  assert.deepStrictEqual(notThere([`videos/${A}.webp`], [`products/${A}.webp`], new Set([`products/${A}.webp`])), [`videos/${A}.webp`])
  // In its own folder, in either place, it is there.
  assert.deepStrictEqual(notThere([`products/${A}.webp`, `videos/${A}.webp`], [`products/${A}.webp`], new Set([`videos/${A}.webp`])), [])
  assert.deepStrictEqual(notThere([`products/${A}.webp`], [], []), [`products/${A}.webp`])
})

test('a saved database: every table but the visitors\' statistics, each key once, sorted', async () => {
  const dump = [
    'COPY public."Product" (id, "productName", "imageUrl") FROM stdin;', `1\tDress\t/api/images/${B}.webp`, `2\tShirt\t/api/images/${B}.webp`, '\\.',
    'COPY public."AnalyticsDailyPhoto" (day, "productId", "photoIndex", image, slug) FROM stdin;', `2026-12-01\t1\t1\t${C}.webp\tx`, `2026-12-01\t1\t2\tproducts/${C}.webp\tx`, `2026-12-01\t1\t3\t/api/videos/public/${C}.mp4\tx`, '\\.',
    'COPY public."AnalyticsEvent" (id, props) FROM stdin;', `1\t{"image":"/api/images/${C}.webp"}`, '\\.',
    'COPY public."ProductVideo" (id, "videoKey", "posterKey") FROM stdin;', `1\tvideos/${A}.mp4\tvideos/${A}.webp`, '\\.',
    'COPY public.plain_table (id, note) FROM stdin;', `1\tproducts/${A}.webp`, '\\.',
  ]
  assert.deepStrictEqual(await keysInDump(dump), [`products/${A}.webp`, `products/${B}.webp`, `videos/${A}.mp4`, `videos/${A}.webp`])
})

test('known limit: text an owner typed that looks like a reference counts as one, so it can refuse, never pass', async () => {
  assert.deepStrictEqual(await keysInDump(['COPY public."Product" (id, description) FROM stdin;', `1\tSee products/${C}.webp for the old photo`, '\\.']), [`products/${C}.webp`])
})
