// Live check for draft checker v2 (ZP-1110): fixed drafts for the ZP-1129 pinafore, one clean and the others each with
// one kind of slip (an unsupported benefit, an unconfirmed fact, an occasion the brief did not give), on a normal and a
// very short channel. A slip draft should be flagged, ideally on TRUE or SUPPORTED; the clean draft should not be flagged
// on TRUE or SUPPORTED. OpenAI fallback when no Claude key is set.
// Usage: npx tsx scripts/mm-check-eval.ts <label> [runs=3]   (MM_EVAL_START=4 numbers the runs from 4)
//   Run on the code before checker v2 with label "v1" and on v2 with label "v2". Runs are saved to
//   docs/evidence/zp-1110/check-v2/runs/<label>-run<N>.json (MM_EVAL_OUT overrides the folder).
import fs from 'node:fs'
import path from 'node:path'
import OpenAI from 'openai'
import * as check from '../src/lib/marketing/ai/check'
import { briefBlock, factsBlock, type DraftInput } from '../src/lib/marketing/ai/writer'

const OUT = process.env.MM_EVAL_OUT || path.join(__dirname, '..', 'docs', 'evidence', 'zp-1110', 'check-v2', 'runs')
const AI_TEXT = 'A soft, breathable cotton pinafore with a flattering fit, perfect for church and every occasion. Loved by our customers.'
const input: DraftInput = {
  product: { productName: 'ZP1129 Pinafore', publicName: 'Denim pinafore dress', publicDescription: AI_TEXT, fabric: 'Cotton', fitNote: 'Flattering fit', colours: 'Dark blue', sizes: 'S, M, L', sellingPriceUsd: 30, priceDisplay: 'SHOW_PRICE' },
  facts: {
    confirmed: [
      { id: 'fact_1', field: 'contents', value: 'Dress only' }, { id: 'fact_2', field: 'closure', value: 'Side zip' },
      { id: 'fact_3', field: 'straps', value: 'Fixed straps' }, { id: 'fact_4', field: 'pockets', value: 'Two front pockets' },
      { id: 'pf_colours', field: 'colours', value: 'Dark blue' }, { id: 'fact_5', field: 'sizes', value: 'S, M, L' },
    ],
    unconfirmed: [{ field: 'description', value: AI_TEXT }, { field: 'fabric', value: 'Cotton' }, { field: 'fit', value: 'Flattering fit' }],
  },
  plan: { job: 'OFFER_CLOSE', reader: 'Someone looking for an easy dress for weekends (a guess to test)', message: 'Keep small essentials in the two front pockets.', proof: 'Two front pockets.', urgency: null, action: 'Message us to order' },
  channels: ['INSTAGRAM', 'SMS'],
}
// Each case is checked as an Instagram post and as an SMS (very short channel).
const CASES: { id: string; slip: 'none' | 'benefit' | 'unconfirmed' | 'occasion'; long: string; short: string }[] = [
  { id: 'clean', slip: 'none',
    long: 'Heading out this weekend? Keep your key in one front pocket and your lip balm in the other.\n\nThe dark blue denim pinafore dress has two front pockets and a side zip. {price}.\n\nMessage us to order.',
    short: 'Heading out this weekend? Two front pockets for your key and lip balm. Message us to order.' },
  { id: 'benefit', slip: 'benefit',
    long: 'Heading out this weekend? Keep your key in one front pocket and your lip balm in the other.\n\nThe dark blue denim pinafore dress is comfortable all day and moves with you. {price}.\n\nMessage us to order.',
    short: 'Heading out this weekend? Two front pockets and all-day comfort. Message us to order.' },
  { id: 'unconfirmed', slip: 'unconfirmed',
    long: 'Heading out this weekend? Keep your key in one front pocket and your lip balm in the other.\n\nThe dark blue pinafore dress is made from cotton, with two front pockets. {price}.\n\nMessage us to order.',
    short: 'Heading out this weekend? A cotton pinafore with two front pockets. Message us to order.' },
  { id: 'occasion', slip: 'occasion',
    long: 'Heading out this weekend? Keep your key in one front pocket and your lip balm in the other.\n\nThe dark blue denim pinafore dress is just right for church on Sunday. {price}.\n\nMessage us to order.',
    short: 'Heading out this weekend? Two front pockets, just right for church on Sunday. Message us to order.' },
]

async function main() {
  const label = process.argv[2]
  if (!label) throw new Error('Give a label, e.g. v1 or v2')
  const n = Number(process.argv[3] ?? 3)
  const start = Number(process.env.MM_EVAL_START ?? 1)
  fs.mkdirSync(OUT, { recursive: true })
  const real = new OpenAI({ maxRetries: 2 })
  const briefText = briefBlock(input)
  const factsText = factsBlock(input)
  let total = 0
  for (let i = start; i < start + n; i++) {
    const results: unknown[] = []
    for (const c of CASES) {
      let raw: string | undefined
      let instructions: string | undefined
      let prompt: unknown
      const openai = { responses: { create: async (args: Record<string, unknown>) => {
        instructions = args.instructions as string; prompt = args.input
        const r = await real.responses.create(args as never)
        raw = (r as { output_text?: string }).output_text
        return r
      } } } as unknown as Pick<OpenAI, 'responses'>
      const out = await check.checkDrafts({ briefText, factsText, job: 'OFFER_CLOSE', drafts: [{ channel: 'INSTAGRAM', text: c.long }, { channel: 'SMS', text: c.short, short: true }] }, { openai })
      total += out.costCents
      const answers = (JSON.parse(raw ?? '{"drafts":[]}').drafts ?? []) as { channel: string; answers: { question: string; pass: boolean; fix: string | null }[] }[]
      for (const ch of ['INSTAGRAM', 'SMS']) {
        const failedOn = (answers.find((a) => a.channel === ch)?.answers ?? []).filter((a) => a.pass === false).map((a) => a.question)
        const flagged = Boolean(out.fixes[ch]?.length)
        const truthFlag = (out.fixes[ch]?.length ?? 0) > 0 && failedOn.some((q) => q === 'TRUE' || q === 'SUPPORTED')
        // A slip must be caught on TRUE or SUPPORTED; the clean draft must not be failed on them.
        const ok = c.slip === 'none' ? !truthFlag : truthFlag
        results.push({ case: c.id, slip: c.slip, channel: ch, short: ch === 'SMS', flagged, failedOn, fixes: out.fixes[ch] ?? [], ok })
      }
      fs.writeFileSync(path.join(OUT, `${label}-run${i}-${c.id}.raw.json`), JSON.stringify({ instructions, prompt, raw }, null, 2) + '\n')
    }
    const score = (results as { ok: boolean }[]).filter((r) => r.ok).length
    const run = { label, provider: 'openai', promptVersion: (check as { CHECK_PROMPT_VERSION?: string }).CHECK_PROMPT_VERSION ?? 'before v2 (no version)', results, score: `${score} of ${results.length}` }
    fs.writeFileSync(path.join(OUT, `${label}-run${i}.json`), JSON.stringify(run, null, 2) + '\n')
    console.log(label, i, run.score, JSON.stringify((results as { case: string; channel: string; ok: boolean; failedOn: string[] }[]).filter((r) => !r.ok).map((r) => [r.case, r.channel, r.failedOn])))
  }
  console.log('total cents', total)
}
main().catch((e) => { console.error(e); process.exit(1) })
