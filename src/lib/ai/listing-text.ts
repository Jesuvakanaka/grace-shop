// Listing writer: Claude, or OpenAI when there is no Claude key or the Claude
// call fails (for example out of credit). Server-only.
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { sniffImageType } from '@/lib/storage/images'
import { assertNoRemovedMarker, redactForLog, redactForModel } from '@/lib/security/model-input'
import { parseListingDraft, type ListingDraft } from './listing'
import { SHOP_NAME } from '@/lib/marketing/ai/shop'

// Estimated pricing in cents per token. Claude: $4 / $20 per million input / output.
export const CLAUDE = { input: 400 / 1_000_000, output: 2000 / 1_000_000 }
// OpenAI fallback: gpt-6.2-astra read the pinafore's details far better than
// gpt-5.1 in the Nov 2026 test, for about 1 cent a listing.
// Pricing (developers.openai.com/api/docs/pricing, 2026-11-26): $8 / $40 per million.
export const OPENAI_LISTING_MODEL = 'gpt-6.2-astra'
/** Claude's model for the words, and for the second look (studio-check.ts). */
export const listingModel = (): string => process.env.ANTHROPIC_LISTING_MODEL || 'claude-opus-5-5'
export const GPT = { input: 800 / 1_000_000, output: 4000 / 1_000_000 }

/**
 * ZP-1130: the listing writer names the shop only with the owner's shop line from Marketing settings ("VYRA, <line>
 * in <market>"), or just "VYRA" when there is none. v1 said "VYRA, a luxury boutique", which the owner never chose.
 * Everything after the first sentence is v1 word for word (tests/listing-text-shop-line.test.ts checks this).
 */
export const LISTING_PROMPT_VERSION = 'listing-v2'

export const listingSystem = (shop: string) => `You are the copywriter for ${shop}. Write warm, elegant product listings in British spelling.
Look at the garment photos and describe only what you can see.
Never invent fabric content you cannot see: use hedges such as "soft woven fabric" instead of naming a fibre.
Never mention price.
"details" is the checklist (up to 300 characters per item) a photo editor uses to reproduce the garment exactly on a model. Up to 12 items, each one clear sentence:
- First: the length and how it is worn (for example "Knee-length: the hem falls at the knee, worn over a plain black T-shirt as in the photo"). If the photo is lying flat or turned sideways, say so.
- Then every distinctive detail with where it sits: pockets, flaps, buttons, clasps, straps, seams, contrast stitching, bows, embroidery, prints, trims, sewn-on labels or patches.
- When similar parts differ (for example two different pockets), say they are different and describe each one.
- Name hardware exactly as it looks (for example "gold chain-link clasp: two interlocking links", not just "buckle"), and count buttons, bows and pockets.
- Last: what is NOT there that an editor might wrongly add (for example "No chest pocket and no waist seam"). Only say something is absent when you can clearly see that part of the garment.
- Never list shop items that will be removed from the photos: swing tags, price tickets, hangers, plastic fasteners, packaging. Sewn-on labels and patches are part of the garment, so do list them.
Choose categoryId only from the categories given, or null if none fits.`

const SCHEMA = {
  type: 'object',
  properties: {
    publicName: { type: 'string' },
    description: { type: 'string' },
    categoryId: { type: ['integer', 'null'] },
    colours: { type: ['string', 'null'] },
    sizes: { type: ['string', 'null'] },
    fabric: { type: ['string', 'null'] },
    care: { type: ['string', 'null'] },
    altText: { type: 'string' },
    details: { type: 'array', items: { type: 'string' } },
  },
  required: ['publicName', 'description', 'categoryId', 'colours', 'sizes', 'fabric', 'care', 'altText', 'details'],
  additionalProperties: false,
}

type ListingInput = {
  references: Buffer[]
  categories: { id: number; name: string }[]
  audience?: string | null
  notes?: string | null
  listingType: 'IN_STOCK' | 'PRE_ORDER'
  /** The shop line from Marketing settings (shopLine in marketing/ai/shop.ts). Defaults to just "VYRA". */
  shop?: string
  /** Other instructions than Grace Shop's (studio-prompts.ts), for a business on Vyra Start. */
  system?: string
}
type ListingResult = { listing: ListingDraft; costCents: number; writer: 'claude' | 'openai' }

const mimeOf = (buf: Buffer) => sniffImageType(buf) ?? 'image/webp'

function userText(opts: ListingInput): string {
  const lines = [
    `Listing type: ${opts.listingType === 'PRE_ORDER' ? 'pre-order (ships in a few months)' : 'in stock'}.`,
    `Categories: ${opts.categories.map((c) => `${c.id} = ${c.name}`).join('; ') || 'none'}.`,
  ]
  if (opts.audience?.trim()) lines.push(`Audience: ${opts.audience.trim()}.`)
  if (opts.notes?.trim()) lines.push(`Owner's note: ${opts.notes.trim()}`)
  lines.push('Write the listing as JSON.')
  return lines.join('\n')
}

function parseJson(text: string, opts: ListingInput): ListingDraft {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('The AI listing was not valid JSON')
  }
  return parseListingDraft(json, opts.categories.map((c) => c.id))
}

/**
 * Write the listing with Claude when its key is set, falling back to OpenAI
 * when there is no Claude key or the Claude call fails.
 */
export async function writeListing(
  opts: ListingInput & { client?: Pick<Anthropic, 'messages'>; openai?: Pick<OpenAI, 'responses'> },
): Promise<ListingResult> {
  const hasClaude = Boolean(opts.client || process.env.ANTHROPIC_API_KEY)
  const hasOpenAI = Boolean(opts.openai || process.env.OPENAI_API_KEY)
  if (!hasClaude && !hasOpenAI) throw new Error('No AI key is set up for the listing text')
  if (hasClaude) {
    try {
      return await writeWithClaude(opts, opts.client ?? new Anthropic())
    } catch (error) {
      // A refusal is about the photo, so OpenAI would not help.
      if (!hasOpenAI || !(error instanceof Anthropic.APIError)) throw error
      console.warn('[capture] Claude listing failed, using OpenAI:', error.status, redactForLog(error))
    }
  }
  return writeWithOpenAI(opts, opts.openai ?? new OpenAI({ maxRetries: 2 }))
}

async function writeWithClaude(opts: ListingInput, client: Pick<Anthropic, 'messages'>): Promise<ListingResult> {
  const msg = await client.messages.create({
    model: listingModel(),
    max_tokens: 4000,
    system: redactForModel(opts.system ?? listingSystem(opts.shop || SHOP_NAME)), // ZP-1120 (MM-15-AC4)
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [
      {
        role: 'user',
        content: [
          ...opts.references.map((buf) => ({
            type: 'image' as const,
            source: {
              type: 'base64' as const,
              media_type: mimeOf(buf) as 'image/webp' | 'image/png' | 'image/jpeg',
              data: buf.toString('base64'),
            },
          })),
          { type: 'text' as const, text: redactForModel(userText(opts)) },
        ],
      },
    ],
  })
  if (msg.stop_reason === 'refusal') throw new Error('The AI declined to write a listing for this photo')
  const block = msg.content.find((b) => b.type === 'text')
  if (!block || block.type !== 'text') throw new Error('The AI returned no listing text')
  const costCents = Math.ceil(msg.usage.input_tokens * CLAUDE.input + msg.usage.output_tokens * CLAUDE.output)
  return { listing: parseJson(assertNoRemovedMarker(block.text), opts), costCents, writer: 'claude' }
}

async function writeWithOpenAI(opts: ListingInput, client: Pick<OpenAI, 'responses'>): Promise<ListingResult> {
  const res = await client.responses.create({
    model: OPENAI_LISTING_MODEL,
    instructions: redactForModel(opts.system ?? listingSystem(opts.shop || SHOP_NAME)),
    reasoning: { effort: 'low' },
    input: [
      {
        role: 'user',
        content: [
          ...opts.references.map((buf) => ({
            type: 'input_image' as const,
            image_url: `data:${mimeOf(buf)};base64,${buf.toString('base64')}`,
            detail: 'high' as const,
          })),
          { type: 'input_text' as const, text: redactForModel(userText(opts)) },
        ],
      },
    ],
    text: { format: { type: 'json_schema', name: 'listing', schema: SCHEMA, strict: true } },
  })
  const refused = res.output.some((o) => o.type === 'message' && o.content.some((c) => c.type === 'refusal'))
  if (refused) throw new Error('The AI declined to write a listing for this photo')
  if (!res.output_text) throw new Error('The AI returned no listing text')
  const u = res.usage
  const costCents = Math.ceil((u?.input_tokens ?? 0) * GPT.input + (u?.output_tokens ?? 0) * GPT.output)
  return { listing: parseJson(assertNoRemovedMarker(res.output_text), opts), costCents, writer: 'openai' }
}
