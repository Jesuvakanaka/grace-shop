// ZP-1666: made-up Studio work for a test copy, so the whole path can be tried with no AI, no key and no cost. Server only.
// On only with VYRA_SAMPLE_AI=true on a server that runs several businesses and has no real AI key.
import { multiBusiness } from '@/lib/business-context'
import type { RunDeps } from '@/lib/capture/run'

export const sampleAi = (): boolean =>
  process.env.VYRA_SAMPLE_AI === 'true' && multiBusiness() && !process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY

/** Three clearly different pictures of the owner's photo: whole, in a setting, close by. */
/** Nobody looks at a made-up picture. The last one is marked, so that the owner sees what a mark is. */
const SAMPLE_MARK = 'Sample: here a second check tells you what to compare with your own photos.'

/**
 * A test copy can try what the owner sees when the AI service is down: a note with these words fails the first request made
 * with it, as a service that does not answer (503), and works after that. Nothing else reads the words.
 */
export const SAMPLE_DOWN_ONCE = 'sample: the service is down once'
const wentDown = new Set<string>()
function downOnce(notes: string | null | undefined): void {
  if (!notes?.includes(SAMPLE_DOWN_ONCE) || wentDown.has(notes)) return
  wentDown.add(notes)
  throw Object.assign(new Error('503 Service Unavailable'), { status: 503 })
}

export const sampleDeps: Pick<RunDeps, 'writeListing' | 'generateFashionPhoto' | 'check'> = {
  check: async ({ made }) => ({ model: 'sample', findings: 'photo' in made && made.slot === 2 ? [{ code: 'unclear', sure: false, note: SAMPLE_MARK }] : [] }),
  writeListing: async ({ notes }) => (downOnce(notes), {
    listing: { publicName: 'Sample product', description: `Sample wording. The real Studio describes what it sees in your photos.${notes ? ` Your note: ${notes}` : ''}`, categoryId: null, colours: null, sizes: null, fabric: null, care: null, altText: 'Sample product', details: [] },
    costCents: 0, writer: 'openai',
  }),
  generateFashionPhoto: async ({ references, prompt }) => {
    const { default: sharp } = await import('sharp')
    const close = /\bA close view|only Image 3\b/.test(prompt), setting = /\nThe setting\n|only Image 2\b/.test(prompt)
    // A little lighter or darker each time, as a real new photo is never the same one again: a repeat is refused.
    const photo = sharp(references[0]).modulate({ brightness: 0.97 + Math.random() * 0.06 })
    if (close) return { png: await photo.resize(1536, 2304, { fit: 'cover' }).extract({ left: 256, top: 300, width: 1024, height: 1536 }).png().toBuffer(), costCents: 0 }
    const png = await photo.resize(setting ? 640 : 860, setting ? 900 : 1200, { fit: 'inside' }).png().toBuffer()
    const { height = 0, width = 0 } = await sharp(png).metadata()
    const floor = await sharp({ create: { width: 1024, height: 420, channels: 3, background: '#c9b79f' } }).png().toBuffer()
    return {
      png: await sharp({ create: { width: 1024, height: 1536, channels: 3, background: setting ? '#e8e4dc' : '#f7f7f5' } })
        .composite([...(setting ? [{ input: floor, left: 0, top: 1116 }] : []), { input: png, left: setting ? 300 : Math.round((1024 - width) / 2), top: setting ? 1300 - height : Math.round((1536 - height) / 2) }])
        .png().toBuffer(),
      costCents: 0,
    }
  },
}
