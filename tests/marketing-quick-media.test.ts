// ZP-1131 Quick post: the tagged photo and the slideshow clip. Pure checks of the drawing and the ffmpeg timing,
// then real renders with sharp and (when ffmpeg is installed) ffmpeg, from made-up photos held in memory.
import { describe, test } from 'node:test'
import { LINE_MAX } from '../src/lib/marketing/quick'
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import sharp from 'sharp'
import { CLIP, TITLE_MAX_WIDTH, cardLayout, clipArgs, clipSeconds, escapeXml, titleBottom, titleLayout, marksSvg, slideshowClip, taggedPhoto, titleSvg, wrapLine } from '../src/lib/marketing/quick-media'
import type { ImageStorage } from '../src/lib/storage/keys'

const KEY_A = `products/${'a'.repeat(32)}.webp`
const KEY_B = `products/${'b'.repeat(32)}.webp`

async function memoryStorage(): Promise<ImageStorage> {
  const make = (r: number, g: number, b: number) => sharp({ create: { width: 800, height: 1000, channels: 3, background: { r, g, b } } }).webp().toBuffer()
  const files = new Map([[KEY_A, await make(20, 40, 90)], [KEY_B, await make(200, 90, 40)]])
  return {
    kind: 'local',
    put: async () => {},
    exists: async (k: string) => files.has(k),
    get: async (k: string) => (files.has(k) ? { stream: new Blob([new Uint8Array(files.get(k)!)]).stream(), size: null, contentType: 'image/webp' } : null),
    remove: async () => {},
  } as unknown as ImageStorage
}

describe('drawing', () => {
  test('long lines wrap at spaces into at most three rows', () => {
    assert.deepStrictEqual(wrapLine('Walk in like you mean it. Now in, $45.'), ['Walk in like you mean it.', 'Now in, $45.'])
    assert.strictEqual(wrapLine('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen', 10).length, 3)
  })
  test('text is escaped, so a line cannot break the drawing', () => {
    assert.strictEqual(escapeXml('<b>&"\''), '&lt;b&gt;&amp;&quot;&apos;')
    assert.ok(titleSvg('Tops & skirts <new>').includes('Tops &amp; skirts &lt;new&gt;'))
  })
  test('the ribbon and stamp are drawn only when asked', () => {
    assert.ok(marksSvg(1080, 1350, { tag: 'PRE_ORDER', ribbon: 'PRE-ORDER', stamp: '$45' }).includes('PRE-ORDER'))
    assert.ok(marksSvg(1080, 1350, { tag: 'PRE_ORDER', ribbon: 'PRE-ORDER', stamp: '$45' }).includes('$45'))
    assert.ok(!marksSvg(1080, 1350, { tag: 'NONE', ribbon: null, stamp: null }).includes('<text'))
  })
})

describe('clip timing', () => {
  test('three photos make the approved 13.2 second clip', () => {
    assert.strictEqual(clipSeconds(3), 13.2)
    assert.strictEqual(clipSeconds(1), 6)
  })
  test('crossfades start 3.6 s apart, the last photo holds for the tail, and there is a silent track', () => {
    const a = clipArgs('/tmp/x', 3, '/tmp/x/out.mp4')
    const graph = a[a.indexOf('-filter_complex') + 1]
    assert.match(graph, /xfade=transition=fade:duration=0\.6:offset=3\.60/)
    assert.match(graph, /xfade=transition=fade:duration=0\.6:offset=7\.20/)
    assert.match(graph, /fade=in:st=0:d=0\.5:alpha=1/)
    assert.ok(a.includes('6') && a.includes('anullsrc=channel_layout=stereo:sample_rate=44100'))
    assert.ok(a.includes('+faststart') && a.includes('yuv420p'))
    assert.strictEqual(a[a.indexOf('-protocol_whitelist') + 1], 'file')
  })
})

describe('heads are never cut (Michael, 1 Dec)', () => {
  test('a clip card shows the whole photo below the words, for tall, usual and wide photos', () => {
    for (const [w, h] of [[900, 1350], [600, 1600], [1200, 800], [1080, 1920]]) {
      const top = titleBottom('Olive dungaree shorts meet a ringer tee.')
      const at = cardLayout(w, h, top)
      assert.ok(at.top >= top, `${w}x${h}: the photo starts below the words`)
      assert.ok(at.top + at.height <= CLIP.height && at.left >= 0 && at.left + at.width <= CLIP.width, `${w}x${h}: the whole photo is on the card`)
      assert.ok(Math.abs(at.width / at.height - w / h) < 0.01, `${w}x${h}: not stretched or cropped`)
    }
    // The usual 2:3 product photo still fills most of the card.
    assert.ok(cardLayout(900, 1350, titleBottom('Navy, always.')).width >= 0.9 * CLIP.width)
  })
  test('nothing is lost at full zoom: the photo sits inside what the 1.07 zoom keeps on screen', () => {
    const s = 1 + CLIP.zoom
    for (const [w, h] of [[900, 1350], [600, 1600], [1200, 800], [1080, 1920]]) {
      const at = cardLayout(w, h, titleBottom('Navy, always.'))
      // After the zoom, a point (x, y) is at (x*s - (W*s - W)/2, y*s): every corner must still be on the 1080x1920 card.
      const shown = (x: number, y: number) => { const X = x * s - (CLIP.width * s - CLIP.width) / 2; const Y = y * s; return X >= -0.5 && X <= CLIP.width + 0.5 && Y <= CLIP.height + 0.5 }
      assert.ok(shown(at.left, at.top + at.height) && shown(at.left + at.width, at.top + at.height), `${w}x${h}: feet and sides stay on screen`)
    }
  })
  test('the longest allowed line with a price always fits inside the card, with nothing dropped', () => {
    const word = 'Message us today to hold yours, sizes two to six, in olive and in navy, while they last now.'
    const line = `${word.slice(0, LINE_MAX)} $1,234.50.`
    const t = titleLayout(line)
    assert.ok(t.rows.length <= 4)
    for (const r of t.rows) assert.ok(r.length * t.size * 0.62 <= TITLE_MAX_WIDTH, `"${r}" fits at ${t.size}px`)
    assert.strictEqual(t.rows.join(' '), line.trim().split(/\s+/).join(' '))
    assert.ok(t.size < 58, 'a long line uses smaller type')
    assert.strictEqual(titleLayout('Navy, always.').size, 58, 'a short line keeps the big type')
    // A run of letters with no spaces is broken, never pushed off the edge.
    for (const r of titleLayout('x'.repeat(80)).rows) assert.ok(r.length * titleLayout('x'.repeat(80)).size * 0.62 <= TITLE_MAX_WIDTH)
  })
  test('the words end lower when the line takes two rows', () => {
    assert.ok(titleBottom('Olive dungaree shorts meet a ringer tee.') > titleBottom('Navy, always.'))
  })
  test('the slow zoom crops from the top, not the centre', () => {
    const a = clipArgs('/tmp/x', 2, '/tmp/x/out.mp4')
    const graph = a[a.indexOf('-filter_complex') + 1]
    assert.match(graph, /crop=1080:1920:\(iw-1080\)\/2:0,/)
  })
})

describe('rendering', () => {
  test('the tagged photo is a 1080 wide JPEG', async () => {
    const out = await taggedPhoto(KEY_A, { tag: 'NEW_IN', ribbon: 'NEW IN', stamp: '$45' }, await memoryStorage())
    const meta = await sharp(out).metadata()
    assert.strictEqual(meta.format, 'jpeg')
    assert.strictEqual(meta.width, 1080)
  })

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
  test('the clip is a vertical H.264 MP4 of the right length', { skip: !hasFfmpeg && 'ffmpeg is not installed here' }, async () => {
    const out = await slideshowClip([KEY_A, KEY_B], 'Navy, always.', { storage: await memoryStorage() })
    assert.strictEqual(out.subarray(4, 8).toString('latin1'), 'ftyp')
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', '-i', 'pipe:0'], { input: out })
    const info = JSON.parse(probe.stdout.toString()) as { format: { duration: string }; streams: { codec_name: string; width?: number; height?: number }[] }
    const video = info.streams.find((s) => s.codec_name === 'h264')!
    assert.strictEqual(video.width, CLIP.width)
    assert.strictEqual(video.height, CLIP.height)
    assert.ok(info.streams.some((s) => s.codec_name === 'aac'))
    assert.ok(Math.abs(Number(info.format.duration) - clipSeconds(2)) < 0.2)
  })

  test('a photo that is not a product photo is refused', async () => {
    await assert.rejects(taggedPhoto('../secrets.webp', { tag: 'NONE', ribbon: null, stamp: null }, await memoryStorage()), /Not a product photo/)
  })
})
