// Live check for the shop line change (ZP-1110): the post writer with the old fallback opening line and with the new
// name-only line, on a synthetic adult product, so a "children's and family" guess would show. OpenAI fallback when no
// Claude key is set. Writes each run (system prompt, user prompt, raw reply, drafts) to docs/evidence/zp-1110/shop-line/runs/.
// Usage: npx tsx scripts/mm-shop-line-eval.ts [runsPerSide=3]
import fs from 'node:fs'
import path from 'node:path'
import OpenAI from 'openai'
import { draftPosts, type DraftInput } from '../src/lib/marketing/ai/writer'
import type { ShopIdentity } from '../src/lib/marketing/ai/shop'

const OUT = path.join(__dirname, '..', 'docs', 'evidence', 'zp-1110', 'shop-line', 'runs')
const OLD_FALLBACK = "a boutique for children's and family clothing"
const input: DraftInput = {
  product: { productName: 'Linen shirt', publicName: "Men's short-sleeved linen shirt", publicDescription: 'Short-sleeved shirt in natural linen with a button front and a chest pocket.', colours: 'Natural, navy', sizes: null, sellingPriceUsd: 0, priceDisplay: 'ASK_FOR_PRICE' },
  plan: { job: 'GET_SEEN', reader: null, message: null, proof: null, urgency: null, action: 'Follow us for new pieces' },
  channels: ['INSTAGRAM'],
  check: false,
}
const GUESS = /\b(child|children|kids?|little ones?|family|families|boutique)\b/i

async function main() {
  const n = Number(process.argv[2] ?? 3)
  fs.mkdirSync(OUT, { recursive: true })
  const real = new OpenAI({ maxRetries: 2 })
  let total = 0
  for (const [side, shop] of [['before', { name: 'VYRA', description: OLD_FALLBACK }], ['after', { name: 'VYRA', description: '' }]] as [string, ShopIdentity][]) {
    for (let i = 1; i <= n; i++) {
      const seen: { instructions?: string; input?: unknown; output?: string } = {}
      const openai = { responses: { create: async (args: Record<string, unknown>) => {
        seen.instructions = args.instructions as string; seen.input = args.input
        const r = await real.responses.create(args as never)
        seen.output = (r as { output_text?: string }).output_text
        return r
      } } } as unknown as Pick<OpenAI, 'responses'>
      const out = await draftPosts({ ...input, shop }, { openai })
      total += out.costCents
      const words = out.drafts.map((d) => d.text).join('\n')
      const run = { side, shopLine: seen.instructions?.split('.')[0], provider: out.writer, promptVersion: out.promptVersion ?? null, system: seen.instructions, user: seen.input, raw: seen.output, drafts: out.drafts, failures: out.failures, costCents: out.costCents, guessesKindOfShop: GUESS.test(words), guessWords: words.match(new RegExp(GUESS.source, 'gi')) ?? [] }
      fs.writeFileSync(path.join(OUT, `${side}-run${i}.json`), JSON.stringify(run, null, 2) + '\n')
      console.log(side, i, run.guessesKindOfShop ? `GUESS ${run.guessWords.join(',')}` : 'no guess', `${out.costCents}c`)
    }
  }
  console.log('total cents', total)
}
main().catch((e) => { console.error(e); process.exit(1) })
