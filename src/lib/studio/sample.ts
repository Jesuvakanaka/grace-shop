// ZP-1666: made-up Studio work for a test copy, so the whole path can be tried with no AI, no key and no cost. Server only.
// On only with VYRA_SAMPLE_AI=true on a server that runs several businesses and has no real AI key.
import { multiBusiness } from '@/lib/business-context'
import type { RunDeps } from '@/lib/capture/run'

export const sampleAi = (): boolean =>
  process.env.VYRA_SAMPLE_AI === 'true' && multiBusiness() && !process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY

let made = 0
export const sampleDeps: Pick<RunDeps, 'writeListing' | 'generateFashionPhoto'> = {
  writeListing: async ({ categories, notes }) => ({
    listing: { publicName: 'Sample product', description: `Sample wording. The real Studio describes what it sees in your photos.${notes ? ` Your note: ${notes}` : ''}`, categoryId: categories[0]?.id ?? null, colours: null, sizes: null, fabric: null, care: null, altText: 'Sample product', details: [] },
    costCents: 0, writer: 'openai',
  }),
  generateFashionPhoto: async ({ references }) => {
    const { default: sharp } = await import('sharp')
    const photo = await sharp(references[0]).resize(860, 1200, { fit: 'inside' }).png().toBuffer()
    return { png: await sharp({ create: { width: 1024, height: 1536, channels: 3, background: { r: 200 + (++made * 23) % 50, g: 200 + (made * 37) % 50, b: 200 + (made * 11) % 50 } } }).composite([{ input: photo, gravity: 'centre' }]).png().toBuffer(), costCents: 0 }
  },
}
