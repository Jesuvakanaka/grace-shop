// VYRA Quick post (ZP-1131): the pictures and clips a quick post goes out with. Server only.
// - The tagged photo: a JPEG copy of the product photo with the tag ribbon (top left) and the price stamp
//   (bottom right) drawn by code, never by the AI, so the spelling and colours are always the same.
// - The slideshow clip: the approved "three-picture clip" style (Michael, 28 Nov 2026). 1080x1920 at 30 fps;
//   each whole photo (never cropped) as large as fits under the words, over a blurred, darkened cover of itself,
//   a slow 1.00 to 1.07 zoom anchored at the top (so it never cuts a head) and centred across, 3.6 s
//   holds with 0.6 s crossfades and a 1.8 s tail; the line in white serif at the top with "VYRA" in gold under it,
//   fading in over 0.5 s. H.264 yuv420p with faststart and a silent AAC track, so a sound can be added in TikTok
//   or Instagram. Frames are composed with sharp; ffmpeg (already in the production image for product videos)
//   does the zoom, crossfades and encoding. Nothing is stored: the file goes back to the owner to post or keep.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { ffmpegPath, runTool, videoTempRoot } from '@/lib/website/video-process'
import { getImageStorage } from '@/lib/storage/images'
import { isValidImageKey, type ImageStorage } from '@/lib/storage/keys'
import { CLIP_TIMING, MAX_CLIP_PHOTOS, clipSeconds, type QuickTag } from './quick'

export { MAX_CLIP_PHOTOS, clipSeconds }

export const CLIP = { width: 1080, height: 1920, fps: 30, ...CLIP_TIMING, zoom: 0.07 } as const
export const PHOTO_WIDTH = 1080
/** The baseline of the first row of words on a clip card. */
const TITLE_Y0 = 110

const RIBBON_COLOURS: Partial<Record<QuickTag, string>> = { SPECIAL: '#9C2F25', COMING_SOON: '#1C5A63', PRE_ORDER: '#5B3F8F' }
const GOLD = 'rgb(230,200,140)'
const SERIF = "'DejaVu Serif', Georgia, serif"
const SANS = "'DejaVu Sans', Arial, sans-serif"

export const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c] as string)

/** Break a line into at most `rows` rows of about `width` characters, at spaces. Pure. */
export function wrapLine(text: string, width = 26, rows = 3): string[] {
  const out: string[] = []
  let cur = ''
  const words = text.trim().split(/\s+/).flatMap((w) => (w.length <= width ? [w] : w.match(new RegExp(`.{1,${width}}`, 'g')) ?? [w]))
  for (const word of words) {
    if (cur && (cur + ' ' + word).length > width) { out.push(cur); cur = word } else cur = cur ? `${cur} ${word}` : word
  }
  if (cur) out.push(cur)
  if (out.length <= rows) return out
  return [...out.slice(0, rows - 1), out.slice(rows - 1).join(' ')]
}


async function photoBytes(storage: ImageStorage, key: string): Promise<Buffer> {
  if (!isValidImageKey(key)) throw new Error('Not a product photo.')
  const got = await storage.get(key)
  if (!got) throw new Error('That photo is missing from storage.')
  return Buffer.from(await new Response(got.stream).arrayBuffer())
}

/** The SVG drawn over the tagged photo: a corner ribbon and a round price stamp. Pure. */
export function marksSvg(w: number, h: number, marks: { tag: QuickTag; ribbon: string | null; stamp: string | null }): string {
  const parts: string[] = []
  const u = w / 1080
  if (marks.ribbon) {
    const fs = Math.round(30 * u)
    const rw = Math.round((marks.ribbon.length * 0.78 * fs) + 64 * u)
    parts.push(`<rect x="0" y="${Math.round(48 * u)}" width="${rw}" height="${Math.round(66 * u)}" fill="${RIBBON_COLOURS[marks.tag] ?? '#1E2629'}"/>`)
    parts.push(`<text x="${Math.round(34 * u)}" y="${Math.round(92 * u)}" font-family="${SANS}" font-weight="700" font-size="${fs}" letter-spacing="${Math.round(4 * u)}" fill="#fff">${escapeXml(marks.ribbon)}</text>`)
  }
  if (marks.stamp) {
    const fs = Math.round(46 * u)
    const sw = Math.round(marks.stamp.length * 0.62 * fs + 64 * u)
    const sh = Math.round(84 * u)
    const x = w - sw - Math.round(40 * u)
    const y = h - sh - Math.round(40 * u)
    parts.push(`<rect x="${x}" y="${y}" width="${sw}" height="${sh}" rx="${sh / 2}" fill="#fff"/>`)
    parts.push(`<text x="${x + sw / 2}" y="${y + sh / 2 + fs * 0.36}" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="${fs}" fill="#1E2629">${escapeXml(marks.stamp)}</text>`)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join('')}</svg>`
}

/** The tagged photo as a JPEG (1080 wide), ready for Facebook, Instagram and WhatsApp Status. */
export async function taggedPhoto(key: string, marks: { tag: QuickTag; ribbon: string | null; stamp: string | null }, storage: ImageStorage = getImageStorage()): Promise<Buffer> {
  const base = sharp(await photoBytes(storage, key)).rotate().resize({ width: PHOTO_WIDTH, withoutEnlargement: false })
  const { data, info } = await base.toBuffer({ resolveWithObject: true })
  if (!marks.ribbon && !marks.stamp) return sharp(data).jpeg({ quality: 88, mozjpeg: true }).toBuffer()
  return sharp(data).composite([{ input: Buffer.from(marksSvg(info.width, info.height, marks)), top: 0, left: 0 }]).jpeg({ quality: 88, mozjpeg: true }).toBuffer()
}

/** Where the words end: the photo starts below this, so the line never sits over a face. Pure. */
export function titleBottom(line: string): number {
  const t = titleLayout(line)
  return TITLE_Y0 + (t.rows.length - 1) * t.leading + 85 + 24
}

/** Type sizes tried for the clip's words, largest first. Below the last, the type steps down by 2px until the line fits. */
const TITLE_SIZES = [58, 50, 44, 38] as const
const TITLE_MIN_SIZE = 20
const TITLE_MAX_ROWS = 4
/** The widest a row may be on the 1080 card, with a margin each side. */
export const TITLE_MAX_WIDTH = 960

/**
 * DejaVu Serif Bold advance widths for the printable ASCII characters (space to ~), in thousandths of an em, read from
 * the font file. Anything else counts as wider than the widest of these (W), so an accent or emoji never runs off.
 */
const SERIF_BOLD_WIDTHS = [
  348, 439, 521, 838, 696, 950, 903, 306, 473, 473, 523, 838, 348, 415, 348, 365, 696, 696, 696, 696, 696, 696, 696, 696,
  696, 696, 369, 369, 838, 838, 838, 586, 1000, 776, 845, 796, 867, 762, 710, 854, 945, 468, 473, 869, 703, 1107, 914, 871,
  752, 871, 831, 722, 744, 872, 776, 1123, 776, 714, 730, 473, 365, 473, 838, 500, 500, 648, 699, 609, 699, 636, 430, 699,
  727, 380, 362, 693, 380, 1058, 727, 667, 699, 699, 527, 563, 462, 727, 581, 861, 596, 581, 568, 643, 364, 643, 838,
] as const
const OTHER_WIDTH = 1250

/** How wide `text` is drawn in DejaVu Serif Bold at `size` px. Pure. */
export function titleWidth(text: string, size: number): number {
  let em = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    em += c >= 32 && c <= 126 ? SERIF_BOLD_WIDTHS[c - 32] : OTHER_WIDTH
  }
  return (em / 1000) * size
}

/** Break a line into rows no wider than `max` px at `size`, at spaces; a word too wide for a row is broken. Pure. */
function wrapToWidth(text: string, size: number, max: number): string[] {
  const fits = (s: string) => titleWidth(s, size) <= max
  const pieces = (word: string): string[] => {
    if (fits(word)) return [word]
    const out: string[] = []
    let cur = ''
    for (const ch of word) {
      if (cur && !fits(cur + ch)) { out.push(cur); cur = ch } else cur += ch
    }
    if (cur) out.push(cur)
    return out
  }
  const rows: string[] = []
  let cur = ''
  for (const word of text.trim().split(/\s+/).flatMap(pieces)) {
    if (cur && !fits(`${cur} ${word}`)) { rows.push(cur); cur = word } else cur = cur ? `${cur} ${word}` : word
  }
  if (cur) rows.push(cur)
  return rows
}

/**
 * The clip's words, always inside the card: the largest type at which the whole line fits in at most four rows of
 * at most TITLE_MAX_WIDTH, measured from the font's real letter widths. A word too wide for a row is broken. Pure.
 */
export function titleLayout(line: string): { rows: string[]; size: number; leading: number } {
  const sizes: number[] = [...TITLE_SIZES]
  for (let s = TITLE_SIZES[TITLE_SIZES.length - 1] - 2; s >= TITLE_MIN_SIZE; s -= 2) sizes.push(s)
  let rows: string[] = []
  let size: number = TITLE_MIN_SIZE
  for (size of sizes) {
    rows = wrapToWidth(line, size, TITLE_MAX_WIDTH)
    if (rows.length <= TITLE_MAX_ROWS) break
  }
  return { rows, size, leading: Math.round(size * 1.24) }
}

/**
 * Where the photo goes on a 1080x1920 card: the whole photo, never cropped, as large as fits below the words and inside what the slow zoom keeps,
 * centred across and placed just under the words (or centred in the space left when it is short). Pure.
 */
export function cardLayout(photoW: number, photoH: number, topLimit: number): { width: number; height: number; left: number; top: number } {
  const { width: W, height: H, zoom } = CLIP
  // The slow zoom grows the card by (1 + zoom) and crops back from the top, centred across: only x in
  // [(W - W/(1+zoom))/2, (W + W/(1+zoom))/2] and y below H/(1+zoom) stay on screen at the end. The photo fits there.
  const safeW = Math.floor(W / (1 + zoom))
  const safeBottom = Math.floor(H / (1 + zoom))
  const room = safeBottom - topLimit
  const scale = Math.min(safeW / photoW, room / photoH)
  const width = Math.round(photoW * scale)
  const height = Math.round(photoH * scale)
  return { width, height, left: Math.round((W - width) / 2), top: topLimit + Math.round((room - height) / 2) }
}

/** One 1080x1920 card: the whole photo below the words, over a blurred, darkened cover of itself. */
async function card(bytes: Buffer, line: string): Promise<Buffer> {
  const { width: W, height: H } = CLIP
  const turned = await sharp(bytes).rotate().toBuffer({ resolveWithObject: true })
  const bg = await sharp(turned.data).resize(W, H, { fit: 'cover' }).blur(40).modulate({ brightness: 0.55 }).toBuffer()
  const at = cardLayout(turned.info.width, turned.info.height, titleBottom(line))
  const fg = await sharp(turned.data).resize(at.width, at.height).toBuffer()
  return sharp(bg).composite([{ input: fg, top: at.top, left: at.left }]).png().toBuffer()
}

/** The transparent text layer: the line at the top, "VYRA" in gold under it. Pure. */
export function titleSvg(line: string): string {
  const { rows, size, leading } = titleLayout(line)
  const y0 = TITLE_Y0
  const text = rows.map((r, i) => `<text x="540" y="${y0 + i * leading}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${size}" fill="#fff">${escapeXml(r)}</text>`).join('')
  const brand = `<text x="540" y="${y0 + (rows.length - 1) * leading + 85}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="32" letter-spacing="6" fill="${GOLD}">VYRA</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CLIP.width}" height="${CLIP.height}"><g style="filter:drop-shadow(0 2px 6px rgba(0,0,0,.6))">${text}${brand}</g></svg>`
}

/** The ffmpeg arguments for n cards (card0.png ...) and title.png in `dir`. Pure, so the timing is testable. */
export function clipArgs(dir: string, n: number, out: string): string[] {
  const { width: W, height: H, fps, segment, fade, tail, zoom } = CLIP
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file']
  const lens = Array.from({ length: n }, (_, i) => segment + (i === n - 1 ? tail : 0))
  lens.forEach((len, i) => args.push('-loop', '1', '-framerate', String(fps), '-t', String(len), '-i', path.join(dir, `card${i}.png`)))
  args.push('-loop', '1', '-framerate', String(fps), '-i', path.join(dir, 'title.png'))
  args.push('-f', 'lavfi', '-t', String(clipSeconds(n)), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100')
  const f: string[] = []
  lens.forEach((len, i) => {
    // Slow zoom: scale up over the segment, then crop back to 1080x1920 from the top, so the zoom never cuts a head.
    // crop works out iw once, from the first frame, so x is worked out again on every frame from the same width the
    // scale gives at time t: the crop stays centred across as the frame grows.
    const grown = `trunc(${W}*(1+${zoom}*t/${len})/2)*2`
    f.push(`[${i}:v]scale=w='${grown}':h=-2:eval=frame,crop=${W}:${H}:x='(${grown}-${W})/2':y=0,setsar=1,fps=${fps},format=yuv420p[v${i}]`)
  })
  let last = 'v0'
  let offset = 0
  for (let i = 1; i < n; i++) {
    offset += segment - fade
    f.push(`[${last}][v${i}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(2)}[x${i}]`)
    last = `x${i}`
  }
  f.push(`[${n}:v]format=rgba,fade=in:st=0:d=0.5:alpha=1[t]`, `[${last}][t]overlay=0:0:shortest=1,format=yuv420p[out]`)
  args.push('-filter_complex', f.join(';'), '-map', '[out]', '-map', `${n + 1}:a`, '-t', String(clipSeconds(n)))
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(fps), '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', '-map_metadata', '-1', out)
  return args
}

/** The slideshow clip as MP4 bytes, from 1 to 5 photos and the chosen line. */
export async function slideshowClip(keys: string[], line: string, opts: { storage?: ImageStorage; ffmpeg?: string; timeoutMs?: number } = {}): Promise<Buffer> {
  if (keys.length < 1 || keys.length > MAX_CLIP_PHOTOS) throw new Error(`Choose 1 to ${MAX_CLIP_PHOTOS} photos for the clip.`)
  const storage = opts.storage ?? getImageStorage()
  const dir = await mkdtemp(path.join(videoTempRoot(), 'vyra-clip-'))
  try {
    for (const [i, k] of keys.entries()) await writeFile(path.join(dir, `card${i}.png`), await card(await photoBytes(storage, k), line))
    await writeFile(path.join(dir, 'title.png'), await sharp(Buffer.from(titleSvg(line))).png().toBuffer())
    const out = path.join(dir, 'clip.mp4')
    await runTool(opts.ffmpeg ?? ffmpegPath(), clipArgs(dir, keys.length, out), { timeoutMs: opts.timeoutMs ?? 120_000, maxStdoutBytes: 64 * 1024 })
    return await readFile(out)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
