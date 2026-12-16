// ZP-1131 Quick post: the tagged photo and the slideshow clip. Pure checks of the drawing and the ffmpeg timing,
// then real renders with sharp and (when ffmpeg is installed) ffmpeg, from made-up photos held in memory.
import { describe, test } from 'node:test'
import { LINE_MAX } from '../src/lib/marketing/quick'
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import sharp from 'sharp'
import { CLIP, TITLE_MAX_WIDTH, cardLayout, clipArgs, clipSeconds, escapeXml, titleBottom, titleLayout, marksSvg, slideshowClip, taggedPhoto, titleSvg, titleWidth, wrapLine } from '../src/lib/marketing/quick-media'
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
    for (const r of t.rows) assert.ok(titleWidth(r, t.size) <= TITLE_MAX_WIDTH, `"${r}" fits at ${t.size}px`)
    assert.strictEqual(t.rows.join(' '), line.trim().split(/\s+/).join(' '))
    assert.strictEqual(titleLayout('Navy, always.').size, 58, 'a short line keeps the big type')
    // A run of letters with no spaces is broken, never pushed off the edge.
    const run = titleLayout('W'.repeat(80))
    assert.ok(run.rows.length <= 4)
    for (const r of run.rows) assert.ok(titleWidth(r, run.size) <= TITLE_MAX_WIDTH)
  })
  test('the words end lower when the line takes two rows', () => {
    assert.ok(titleBottom('Olive dungaree shorts meet a ringer tee.') > titleBottom('Navy, always.'))
  })
  test('the slow zoom crops from the top, centred across on every frame', () => {
    const a = clipArgs('/tmp/x', 2, '/tmp/x/out.mp4')
    const graph = a[a.indexOf('-filter_complex') + 1]
    assert.match(graph, /crop=1080:1920:x='\(trunc\(1080\*\(1\+0\.07\*t\/4\.2\)\/2\)\*2-1080\)\/2':y=0,/)
  })
  test('capitals and wide letters are measured, not averaged', () => {
    assert.ok(titleWidth('WWWW', 58) > titleWidth('iiii', 58) * 2)
    // 25 capitals at 58px measure about 1,250px, so they must not share one row (they did with the old 0.62 em guess).
    const t = titleLayout('NEW WOMENS MAXI GOWNS NOW')
    for (const r of t.rows) assert.ok(titleWidth(r, t.size) <= TITLE_MAX_WIDTH, `"${r}" fits at ${t.size}px`)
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

  // The white of the words, as drawn: no pixel may sit outside the 960 px middle of the card (60 px margin a side).
  const inkColumns = async (line: string) => {
    const { data, info } = await sharp(Buffer.from(titleSvg(line))).raw().toBuffer({ resolveWithObject: true })
    let left = Infinity
    let right = -1
    for (let y = 0; y < titleBottom(line); y++) for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels
      if (data[i + 3] > 200 && data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) { left = Math.min(left, x); right = Math.max(right, x) }
    }
    return { left, right }
  }
  test('drawn words stay inside the card, even all capitals heavy in W and M at the longest line with a price', async () => {
    const margin = (CLIP.width - TITLE_MAX_WIDTH) / 2
    const caps = 'WOMENS MAXI GOWNS NOW IN: MEGA WOW MEMBERS MUM AND WOMEN WOW MAXI GOWN MEGA MUM MEMBERS WO'
    assert.strictEqual(caps.length, LINE_MAX)
    const lines = [
      `${caps} $1,234.50.`,
      'NEW WOMENS MAXI GOWNS NOW',
      'BLACK FRIDAY MEGA SALE NOW ON: WOMENS AND MENS DENIM, GOWNS AND MAXI DRESSES AT HALF. $45.',
      'W'.repeat(LINE_MAX),
    ]
    for (const line of lines) {
      const t = titleLayout(line)
      assert.ok(t.rows.length <= 4, `${line}: ${t.rows.length} rows`)
      assert.strictEqual(t.rows.join('').replace(/\s/g, ''), line.replace(/\s/g, ''), `${line}: nothing dropped`)
      const ink = await inkColumns(line)
      assert.ok(ink.left >= margin - 2 && ink.right <= CLIP.width - margin + 2, `${line}: drawn from x=${ink.left} to x=${ink.right}`)
    }
  })

  test('at full zoom all four edges of the photo are still on screen, and the zoom stays centred', { skip: !hasFfmpeg && 'ffmpeg is not installed here' }, async () => {
    // A 2:3 photo with a blue stripe down each side and a red stripe across the top and bottom.
    const [w, h, s] = [900, 1350, 8]
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#ccc"/><rect width="${s}" height="${h}" fill="#00f"/><rect x="${w - s}" width="${s}" height="${h}" fill="#00f"/><rect width="${w}" height="${s}" fill="#f00"/><rect y="${h - s}" width="${w}" height="${s}" fill="#f00"/></svg>`
    const bytes = await sharp(Buffer.from(svg)).webp({ quality: 95 }).toBuffer()
    const storage = { kind: 'local', put: async () => {}, exists: async () => true, get: async () => ({ stream: new Blob([new Uint8Array(bytes)]).stream(), size: null, contentType: 'image/webp' }), remove: async () => {} } as unknown as ImageStorage
    const line = 'Navy, always.'
    const clip = await slideshowClip([KEY_A], line, { storage })
    const at = cardLayout(w, h, titleBottom(line))
    // The last frame, where the zoom is largest.
    const frame = spawnSync('ffmpeg', ['-v', 'error', '-sseof', '-0.1', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: clip, maxBuffer: 1 << 26 }).stdout
    assert.strictEqual(frame.length, CLIP.width * CLIP.height * 3)
    const px = (x: number, y: number) => frame.subarray((y * CLIP.width + x) * 3, (y * CLIP.width + x) * 3 + 3)
    const blue = (x: number, y: number) => { const [r, g, b] = px(x, y); return b > 150 && r < 90 && g < 90 }
    const red = (x: number, y: number) => { const [r, g, b] = px(x, y); return r > 150 && g < 90 && b < 90 }
    const midY = at.top + Math.round(at.height / 2)
    const cols = Array.from({ length: CLIP.width }, (_, x) => x).filter((x) => blue(x, midY))
    assert.ok(cols.some((x) => x < 100), `left edge on screen (blue at ${cols[0]})`)
    assert.ok(cols.some((x) => x > CLIP.width - 100), `right edge on screen (blue at ${cols.at(-1)})`)
    assert.ok(Math.abs(cols[0] - (CLIP.width - 1 - cols.at(-1)!)) <= 6, `zoom centred: ${cols[0]} from the left, ${CLIP.width - 1 - cols.at(-1)!} from the right`)
    // Inside the photo's column, look for the red top and bottom stripes (the blurred cover behind is dark, not red).
    const rows = Array.from({ length: CLIP.height }, (_, y) => y).filter((y) => y > at.top - 20 && y < CLIP.height - 2 && red(CLIP.width / 2, y))
    assert.ok(rows.some((y) => y < at.top + 40), 'top edge on screen')
    assert.ok(rows.some((y) => y > at.top + at.height), `bottom edge on screen (red rows end at ${rows.at(-1)})`)
  })

  test('a photo that is not a product photo is refused', async () => {
    await assert.rejects(taggedPhoto('../secrets.webp', { tag: 'NONE', ribbon: null, stamp: null }, await memoryStorage()), /Not a product photo/)
  })
})
