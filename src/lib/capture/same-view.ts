// ZP-1674: one picture must not fill two places. Server only.
import sharp from 'sharp'

const W = 16
const H = 16
/** Smaller steps than this come from saving the picture, not from what is in it. */
const CLEARLY = 6

/** The picture as 17 x 16 shades of grey, so its size and file type do not matter. */
const small = (picture: Buffer): Promise<Buffer> => sharp(picture).flatten({ background: '#fff' }).greyscale().resize(W + 1, H, { fit: 'fill', kernel: 'mitchell' }).raw().toBuffer()

/** 256 yes/no answers: is each spot clearly lighter than the one to its right? A little more light does not matter. */
const outline = (px: Buffer): boolean[] =>
  Array.from({ length: W * H }, (_, i) => {
    const at = Math.floor(i / W) * (W + 1) + (i % W)
    return px[at] > px[at + 1] + CLEARLY
  })

/** True for a clear repeat only. Anything less certain is left to the owner's eyes. */
export async function sameView(a: Buffer, b: Buffer): Promise<boolean> {
  const [x, y] = await Promise.all([small(a), small(b)])
  if (x.reduce((sum, v, i) => sum + Math.abs(v - y[i]), 0) / x.length < 2) return true
  const [p, q] = [outline(x), outline(y)]
  const marks = p.filter((v, i) => v || q[i]).length // few on a pale product before a pale wall: then the outline proves little
  return p.filter((v, i) => v !== q[i]).length <= Math.min(8, marks / 5)
}
