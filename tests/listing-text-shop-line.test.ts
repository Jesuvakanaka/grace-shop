// ZP-1130: the listing writer names the shop only with the owner's shop line. Apart from that one phrase, the
// prompt is the v1 text word for word (docs/evidence/zp-1130/approved-text/listing-writer-v1.txt).
import { test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { LISTING_PROMPT_VERSION, listingSystem, writeListing } from '../src/lib/ai/listing-text'

const V1 = fs.readFileSync(path.join(__dirname, '..', 'docs', 'evidence', 'zp-1130', 'approved-text', 'listing-writer-v1.txt'), 'utf8')

test('v1 file is the text that was in the code (SHA-256 pinned)', () => {
  assert.strictEqual(createHash('sha256').update(V1).digest('hex').slice(0, 8), 'c58bb446')
})

test('v2 is v1 with only "VYRA, a luxury boutique" replaced by the shop line', () => {
  assert.strictEqual(LISTING_PROMPT_VERSION, 'listing-v2')
  assert.strictEqual(listingSystem('VYRA, a luxury boutique'), V1)
  assert.strictEqual(listingSystem('VYRA'), V1.replace('VYRA, a luxury boutique.', 'VYRA.'))
  for (const shop of ['VYRA', 'VYRA, clothing for women and girls in Harare']) {
    assert.doesNotMatch(listingSystem(shop), /luxury|boutique/i)
    assert.ok(listingSystem(shop).startsWith(`You are the copywriter for ${shop}. Write warm`))
  }
})

test('both providers receive the shop line, and "VYRA" alone when none is given', async () => {
  const seen: string[] = []
  type TextClient = NonNullable<Parameters<typeof writeListing>[0]['client']>
  type OpenAIClient = NonNullable<Parameters<typeof writeListing>[0]['openai']>
  const json = JSON.stringify({ publicName: 'X', description: 'Y', categoryId: null, colours: null, sizes: null, fabric: null, care: null, altText: 'Z', details: [] })
  const client = { messages: { create: async (a: { system: string }) => (seen.push(a.system), { stop_reason: 'end_turn', content: [{ type: 'text', text: json }], usage: { input_tokens: 1, output_tokens: 1 } }) } } as unknown as TextClient
  const openai = { responses: { create: async (a: { instructions: string }) => (seen.push(a.instructions), { output: [], output_text: json, usage: { input_tokens: 1, output_tokens: 1 } }) } } as unknown as OpenAIClient
  const base = { references: [], categories: [], listingType: 'IN_STOCK' as const }
  await writeListing({ ...base, client, shop: 'VYRA, clothing for women and girls in Harare' })
  const savedKey = process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  try { await writeListing({ ...base, openai }) } finally { if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey }
  assert.ok(seen[0].startsWith('You are the copywriter for VYRA, clothing for women and girls in Harare. '))
  assert.ok(seen[1].startsWith('You are the copywriter for VYRA. '))
})
