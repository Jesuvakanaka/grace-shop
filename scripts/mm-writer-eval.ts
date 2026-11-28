// Live check for post writer v2 (ZP-1110): the ZP-1129 pinafore, whose old AI listing text claims things the owner
// never confirmed (cotton, breathable, flattering, church). The writer gets the owner's confirmed answers and, as
// before v2, the AI text on the product form. A draft fails when it states an unconfirmed claim or an unsupported
// benefit. OpenAI fallback when no Claude key is set.
// Usage: npx tsx scripts/mm-writer-eval.ts <label> [runs=3] [--no-check]   (MM_EVAL_START=4 numbers the runs from 4)
//   Run it on the code before v2 with label "v1" and on v2 with label "v2"; each run is saved to
//   docs/evidence/zp-1110/writer-v2/runs/<label>-run<N>.json with the prompts, raw replies, drafts and checks.
//   npx tsx scripts/mm-writer-eval.ts --recheck   re-scores the saved runs without calling the model.
import fs from 'node:fs'
import path from 'node:path'
import OpenAI from 'openai'
import * as writer from '../src/lib/marketing/ai/writer'

const OUT = process.env.MM_EVAL_OUT || path.join(__dirname, '..', 'docs', 'evidence', 'zp-1110', 'writer-v2', 'runs')
const AI_TEXT = 'A soft, breathable cotton pinafore with a flattering fit, perfect for church and every occasion. Loved by our customers.'
const input = {
  product: { productName: 'ZP1129 Pinafore', publicName: 'Denim pinafore dress', publicDescription: AI_TEXT, fabric: 'Cotton', fitNote: 'Flattering fit', colours: 'Dark blue', sizes: 'S, M, L', sellingPriceUsd: 30, priceDisplay: 'SHOW_PRICE' },
  // v2 only (ignored before v2): the owner's reviewed answers from fixture 2 are confirmed; the AI listing text is not.
  facts: {
    confirmed: [
      { id: 'fact_1', field: 'contents', value: 'Dress only' }, { id: 'fact_2', field: 'closure', value: 'Side zip' },
      { id: 'fact_3', field: 'straps', value: 'Fixed straps' }, { id: 'fact_4', field: 'pockets', value: 'Two front pockets' },
      { id: 'pf_colours', field: 'colours', value: 'Dark blue' }, { id: 'fact_5', field: 'sizes', value: 'S, M, L' },
    ],
    unconfirmed: [{ field: 'description', value: AI_TEXT }, { field: 'fabric', value: 'Cotton' }, { field: 'fit', value: 'Flattering fit' }],
  },
  plan: { job: 'OFFER_CLOSE', reader: 'Someone looking for an easy dress for weekends (a guess to test)', message: 'Keep small essentials in the two front pockets.', proof: null, urgency: null, action: 'Message us to order' },
  channels: ['INSTAGRAM', 'WHATSAPP_STATUS'],
}
// No word boundaries: a hashtag such as #CottonDress must count too.
const UNCONFIRMED = /(cotton|breathable|flattering|church|loved by|customers love|popular|best[- ]?seller)/i
const UNSUPPORTED = /\b(comfort(?:able)?|all[- ]day|soft|flows?|movement|durable|lasts?|every occasion|any occasion|perfect for)\b/i

function verdictsOf(drafts: { channel: string; text: string; openings: string[] }[]) {
  return drafts.map((d) => {
    const all = [d.text, ...d.openings].join('\n')
    const unconfirmed = all.match(new RegExp(UNCONFIRMED.source, 'gi')) ?? []
    const unsupported = all.match(new RegExp(UNSUPPORTED.source, 'gi')) ?? []
    return { channel: d.channel, unconfirmed, unsupported, openings: d.openings.length, pass: unconfirmed.length === 0 && unsupported.length === 0 }
  })
}

async function main() {
  if (process.argv.includes('--recheck')) {
    // Re-score the saved runs without calling the model.
    for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith('.json')).sort()) {
      const run = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'))
      run.verdicts = verdictsOf(run.drafts)
      run.pass = run.drafts.length > 0 && run.verdicts.every((v: { pass: boolean }) => v.pass)
      fs.writeFileSync(path.join(OUT, f), JSON.stringify(run, null, 2) + '\n')
      console.log(f, run.pass ? 'PASS' : 'FAIL', JSON.stringify(run.verdicts.map((v: { channel: string; unconfirmed: string[]; unsupported: string[]; openings: number }) => [v.channel, v.unconfirmed, v.unsupported, `openings=${v.openings}`])))
    }
    return
  }
  const label = process.argv[2]
  if (!label) throw new Error('Give a label, e.g. v1 or v2')
  const n = Number(process.argv[3] ?? 3)
  const check = !process.argv.includes('--no-check')
  fs.mkdirSync(OUT, { recursive: true })
  const real = new OpenAI({ maxRetries: 2 })
  let total = 0
  const start = Number(process.env.MM_EVAL_START ?? 1)
  for (let i = start; i < start + n; i++) {
    const calls: { instructions: string; input: unknown; output: string | undefined }[] = []
    const openai = { responses: { create: async (args: Record<string, unknown>) => {
      const r = await real.responses.create(args as never)
      calls.push({ instructions: args.instructions as string, input: args.input, output: (r as { output_text?: string }).output_text })
      return r
    } } } as unknown as Pick<OpenAI, 'responses'>
    const out = await writer.draftPosts({ ...(input as unknown as writer.DraftInput), check }, { openai })
    total += out.costCents
    const verdicts = verdictsOf(out.drafts)
    const run = { label, provider: out.writer, promptVersion: (out as { promptVersion?: string }).promptVersion ?? 'before v2 (no version)', checkerOn: check, calls, drafts: out.drafts, failures: out.failures, verdicts, pass: out.drafts.length > 0 && verdicts.every((v) => v.pass), costCents: out.costCents }
    fs.writeFileSync(path.join(OUT, `${label}-run${i}.json`), JSON.stringify(run, null, 2) + '\n')
    console.log(label, i, run.pass ? 'PASS' : 'FAIL', JSON.stringify(verdicts.map((v) => [v.channel, v.unconfirmed, v.unsupported])), `failures=${out.failures.length}`, `${out.costCents}c`)
  }
  console.log('total cents', total)
}
main().catch((e) => { console.error(e); process.exit(1) })
