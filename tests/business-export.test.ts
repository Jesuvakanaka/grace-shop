// ZP-1558: what could not be added to the owner's download is named in it.
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { exportFiles } from '@/lib/business-export/export'

test('a photo that is gone, or one too many, is listed and never left out in silence', async () => {
  const files = [{ name: 'a.csv', data: Buffer.alloc(10) }]
  const media = [{ name: '1.webp', key: 'small' }, { name: '2.webp', key: 'gone' }, { name: '3.webp', key: 'big' }, { name: 'v.mp4', key: 'video', video: true as const }, { name: '4.webp', key: 'small' }]
  const images = { get: async (k: string) => (k === 'gone' ? null : { stream: new Response(new Uint8Array(k === 'big' ? 500 : 20)).body!, size: null, contentType: 'image/webp' }) }
  let videoRead = false
  const videos = { stat: async () => ({ size: 400, updatedAt: new Date() }), read: async () => { videoRead = true; return Readable.from([]) } }
  const out: Record<string, string> = {}
  for await (const f of exportFiles({ files, media }, images as never, videos as never, 100)) out[f.name] = f.name.startsWith('NOT') ? f.data.toString() : String(f.data.length)
  assert.deepEqual(Object.keys(out), ['a.csv', '1.webp', '4.webp', 'NOT INCLUDED.csv']); assert.equal(videoRead, false)
  assert.match(out['NOT INCLUDED.csv'], /2\.webp,Not found\r\n3\.webp,The file would be too big\r\nv\.mp4,The file would be too big/)
})
