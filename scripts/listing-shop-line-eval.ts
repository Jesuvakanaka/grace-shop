// Live check for ZP-1130: the "Add with AI" listing writer, v1 ("VYRA, a luxury boutique") against v2 (the shop line,
// here empty so just "VYRA"), on the synthetic AI-generated pinafore photo. OpenAI fallback when no Claude key is set.
// Writes each run (system prompt, user text, raw reply) to docs/evidence/zp-1130/runs/ and prints the luxury words found.
// Usage: npx tsx scripts/listing-shop-line-eval.ts <photo> [runsPerSide=2]
import fs from 'node:fs'
import path from 'node:path'
import OpenAI from 'openai'
import { listingSystem, writeListing } from '../src/lib/ai/listing-text'

const OUT = path.join(__dirname, '..', 'docs', 'evidence', 'zp-1130', 'runs')
const WORDS = /\b(luxury|luxurious|boutique|premium|exclusive|opulent|high-end|designer)\b/gi

async function main() {
  const photo = fs.readFileSync(process.argv[2])
  const n = Number(process.argv[3] ?? 2)
  fs.mkdirSync(OUT, { recursive: true })
  const real = new OpenAI({ maxRetries: 2 })
  delete process.env.ANTHROPIC_API_KEY // same provider both sides
  let cost = 0
  for (const [side, shop] of [['v1', 'VYRA, a luxury boutique'], ['v2', 'VYRA']] as const) {
    for (let i = 1; i <= n; i++) {
      const seen: { instructions?: string; output?: string } = {}
      const openai = { responses: { create: async (args: Record<string, unknown>) => {
        seen.instructions = args.instructions as string
        const r = await real.responses.create(args as never)
        seen.output = (r as { output_text?: string }).output_text
        return r
      } } } as unknown as OpenAI
      const r = await writeListing({ references: [photo], categories: [{ id: 1, name: 'Dresses' }], listingType: 'IN_STOCK', shop, openai })
      cost += r.costCents
      const text = [r.listing.publicName, r.listing.description, r.listing.altText].join('\n')
      const found = [...new Set((text.match(WORDS) ?? []).map((w) => w.toLowerCase()))]
      fs.writeFileSync(path.join(OUT, `${side}-run${i}.json`), JSON.stringify({ side, shop, systemMatchesCode: seen.instructions === listingSystem(shop), system: seen.instructions, rawReply: seen.output, listing: r.listing, positioningWordsInCopy: found, costCents: r.costCents }, null, 2))
      console.log(side, i, 'positioning words in name/description/alt text:', found.join(', ') || 'none')
    }
  }
  console.log('total cost (cents, estimate):', cost)
}
main().catch((e) => { console.error(e); process.exit(1) })
