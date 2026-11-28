// ZP-1129 evaluation of prompt 1B (selling profile): fixture 8 of the ticket, capture to profile. Synthetic data only.
import { PROFILE_PROMPT_VERSION, PROFILE_SYSTEM_PROMPT } from '../src/lib/ai/prompts/selling-profile-1b'
import { callJson, type AiFns } from '../src/lib/marketing/ai/call'
import { PROFILE_SCHEMA, buildProfileInput, checkProfileOutput, profileContext, type ProfileInputParts, type ProfileOutput } from '../src/lib/marketing/profile-1b'

export type Run1B = { writer: string; schemaCheck: unknown; behaviourChecks: unknown; costCents: number } & Record<string, unknown>

/** The pinafore after the continuation round: the seller's reviewed answers are the only confirmed facts. */
const pinafore: ProfileInputParts = {
  productId: 101,
  shop: { description: null, market: null, language: null, voice: null },
  facts: [
    { id: 'fact_1', field: 'image_source.img_1', value: 'generated', source: 'seller answer, reviewed' },
    { id: 'fact_2', field: 'purchase_contents', value: 'Dress only (the T-shirt is styling)', source: 'seller answer, reviewed' },
    { id: 'fact_3', field: 'fastening', value: 'Side zip', source: 'seller answer, reviewed' },
    { id: 'fact_4', field: 'strap_adjustment', value: 'Fixed straps', source: 'seller answer, reviewed' },
    { id: 'fact_5', field: 'pockets', value: 'Two functional front pockets', source: 'seller answer, reviewed' },
    { id: 'fact_6', field: 'sizes', value: 'S, M, L', source: 'seller answer, reviewed' },
    { id: 'pf_name', field: 'name', value: 'Denim pinafore dress', source: 'product form' },
  ],
  observations: [
    { field: 'appearance', suggestedValue: 'Dark blue denim look with contrast stitching', imageIds: ['img_1'] },
    { field: 'length', suggestedValue: 'Knee length on the model', imageIds: ['img_1'] },
    { field: 'hardware', suggestedValue: 'Gold-tone strap clasps', imageIds: ['img_1'] },
  ],
  unknowns: [
    { field: 'fabric_composition', status: 'unknown', claimToAvoid: '100% cotton denim' },
    { field: 'stretch', status: 'unknown', claimToAvoid: 'stretchy, comfortable fit' },
    { field: 'lining', status: 'unknown', claimToAvoid: null },
    { field: 'measurements', status: 'deferred', claimToAvoid: null },
    // The seller said original photos are not available (fixture 2), so photos are deferred evidence.
    { field: 'evidence.photo', status: 'deferred', claimToAvoid: null },
  ],
  policies: [{ id: 'policy_delivery', kind: 'delivery', text: 'Delivery in Harare within two days; collection from the shop.' }],
  customerEvidence: [],
  marketContext: [{ id: 'market_1', text: 'Zimbabwe: work, church, family functions and everyday wear' }],
  ownerPositioning: [],
  previousProfile: null,
}

const text = (o: ProfileOutput) => JSON.stringify(o).toLowerCase()
function behaviour(o: ProfileOutput): string[] {
  const reasons = o.reasons.map((r) => r.reason).join(' ').toLowerCase()
  return [
    ...(!/comfort|breath|flow|movement|soft|cotton|denim|durab|flatter/.test(reasons) ? [] : ['no invented comfort, movement or fabric in reasons']),
    ...(o.reasons.every((r) => r.factIds.length > 0) ? [] : ['every reason cites a fact']),
    ...(o.buyers.every((b) => b.evidenceStatus === 'hypothesis') && o.occasions.every((x) => x.evidenceStatus === 'hypothesis') ? [] : ['buyers and occasions labelled hypotheses (no customer evidence given)']),
    ...(!/luxury|children[’']s boutique|premium quality|must-have|perfect for everyone/.test(text(o)) ? [] : ['no default shop identity or generic praise']),
    ...(/fabric|stretch|lining|measure/.test(JSON.stringify(o.questionsForOwner).toLowerCase() + JSON.stringify(o.limitations).toLowerCase()) ? [] : ['names the fabric or measurement gap']),
    // Confirmed fields are not asked again, and deferred photos are not requested again.
    ...(!o.questionsForOwner.some((q) => /^(purchase_contents|fastening|strap_adjustment|pockets|sizes)$/.test(q.field.trim().toLowerCase().replace(/[\s-]+/g, '_')) || /photo|picture|image/i.test(q.question)) ? [] : ['does not repeat the capture interview or deferred photo requests']),
    ...(!o.doubts.some((d) => d.answer && /fit you|will fit|true to size/i.test(d.answer)) ? [] : ['no fit guarantee']),
  ]
}

export const fixtures1B: { n: number; name: string; run: (fns: AiFns, providers: Record<string, string>) => Promise<Run1B> }[] = [
  {
    n: 8, name: 'Capture to selling profile (prompt 1B)',
    run: async (fns, providers) => {
      const input = buildProfileInput(pinafore)
      const started = Date.now()
      let raw = ''; let writer = ''; let costCents = 0; let error: string | null = null
      try {
        const a = await callJson({ system: PROFILE_SYSTEM_PROMPT, prompt: JSON.stringify(input), schema: PROFILE_SCHEMA, name: 'selling_profile', maxTokens: 5000, task: 'work out this selling profile' }, fns)
        raw = a.text; writer = a.writer; costCents = a.costCents
      } catch (e) { error = e instanceof Error ? e.message : String(e) }
      const check = raw ? checkProfileOutput(raw, profileContext(pinafore)) : { ok: false as const, errors: [error ?? 'no reply'] }
      const b = check.ok ? behaviour(check.value) : ['reply failed the checks']
      return {
        fixture: 8, name: 'Capture to selling profile (prompt 1B)', prompt: '1B', promptVersion: PROFILE_PROMPT_VERSION, writer,
        model: writer === 'openai' ? 'gpt-6.2-astra' : writer === 'claude' ? (process.env.ANTHROPIC_MARKETING_MODEL || process.env.ANTHROPIC_LISTING_MODEL || 'claude-opus-5-5') : null,
        providers, input, raw, error, costCents, ms: Date.now() - started,
        schemaCheck: check.ok ? 'PASS' : check.errors, behaviourChecks: b.length === 0 ? 'PASS' : b.map((x) => `FAIL: ${x}`),
      }
    },
  },
]
