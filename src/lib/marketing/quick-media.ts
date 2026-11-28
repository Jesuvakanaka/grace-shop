// VYRA Quick post (ZP-1131): the pictures and clips a quick post goes out with. Server only.
// - The tagged photo: a JPEG copy of the product photo with the tag ribbon (top left) and the price stamp
//   (bottom right) drawn by code, never by the AI, so the spelling and colours are always the same.
// - The slideshow clip: the approved "three-picture clip" style (Michael, 28 Nov 2026). 1080x1920 at 30 fps;
//   each photo fitted to full width over a blurred, darkened cover of itself, a slow 1.00 to 1.07 zoom, 3.6 s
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

export const CLIP = { width: 1080, height: 1920, fps: 30, ...CLIP_TIMING, zoom: 0.07, shift: 70 } as const
export const PHOTO_WIDTH = 1080

const RIBBON_COLOURS: Partial<Record<QuickTag, string>> = { SPECIAL: '#9C2F25', COMING_SOON: '#1C5A63', PRE_ORDER: '#5B3F8F' }
const GOLD = 'rgb(230,200,140)'
const SERIF = "'DejaVu Serif', Georgia, serif"
const SANS = "'DejaVu Sans', Arial, sans-serif"

export const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c] as string)

/** Break a line into at most `rows` rows of about `width` characters, at spaces. Pure. */
export function wrapLine(text: string, width = 26, rows = 3): string[] {
  const out: string[] = []
  let cur = ''
  for (const word of text.trim().split(/\s+/)) {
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

/** One 1080x1920 card: the photo at full width over a blurred, darkened cover of itself, shifted down. */
async function card(bytes: Buffer): Promise<Buffer> {
  const { width: W, height: H, shift } = CLIP
  const bg = await sharp(bytes).rotate().resize(W, H, { fit: 'cover' }).blur(40).modulate({ brightness: 0.55 }).toBuffer()
  const fg = await sharp(bytes).rotate().resize({ width: W }).toBuffer({ resolveWithObject: true })
  const fh = Math.min(fg.info.height, H)
  const top = Math.max(0, Math.min(H - fh, Math.round((H - fh) / 2) + shift))
  const fgCut = fg.info.height > H ? await sharp(fg.data).extract({ left: 0, top: Math.round((fg.info.height - H) / 2), width: W, height: H }).toBuffer() : fg.data
  return sharp(bg).composite([{ input: fgCut, top, left: 0 }]).png().toBuffer()
}

/** The transparent text layer: the line at the top, "VYRA" in gold under it. Pure. */
export function titleSvg(line: string): string {
  const rows = wrapLine(line)
  const y0 = 110
  const text = rows.map((r, i) => `<text x="540" y="${y0 + i * 72}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="58" fill="#fff">${escapeXml(r)}</text>`).join('')
  const brand = `<text x="540" y="${y0 + (rows.length - 1) * 72 + 85}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="32" letter-spacing="6" fill="${GOLD}">VYRA</text>`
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
    // Slow zoom: scale up over the segment, then crop the centre back to 1080x1920.
    f.push(`[${i}:v]scale=w='trunc(${W}*(1+${zoom}*t/${len})/2)*2':h=-2:eval=frame,crop=${W}:${H},setsar=1,fps=${fps},format=yuv420p[v${i}]`)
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
    for (const [i, k] of keys.entries()) await writeFile(path.join(dir, `card${i}.png`), await card(await photoBytes(storage, k)))
    await writeFile(path.join(dir, 'title.png'), await sharp(Buffer.from(titleSvg(line))).png().toBuffer())
    const out = path.join(dir, 'clip.mp4')
    await runTool(opts.ffmpeg ?? ffmpegPath(), clipArgs(dir, keys.length, out), { timeoutMs: opts.timeoutMs ?? 120_000, maxStdoutBytes: 64 * 1024 })
    return await readFile(out)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
