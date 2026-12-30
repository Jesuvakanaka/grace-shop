// ZP-1622: a record of every request to an AI provider for the Studio, in the business's own database, with what it cost
// Vyra. Server only, and only where credits pay for the work. The row is written before the request leaves, so a request is
// known even when the server stops before the answer. It holds no prompt, no picture and none of the provider's words.
//
// The providers' own silent retries are off here: each try is its own row. A try is repeated only when the provider said
// that it did not do the work. When no answer came, the work may have been done and paid for: it is written down at an
// estimated cost, and the owner decides whether to try again.
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { Prisma, PrismaClient, StudioOutcome } from '@prisma/client'
import { CLAUDE, GPT } from '@/lib/ai/listing-text'
import { FALLBACK_CENTS, photoCostCents } from '@/lib/ai/openai-images'
import { WebsiteError } from '@/lib/website/error'
import { checkOf, type CheckUnit, type Unit } from './prices'

export type ProviderClients = { claude?: Pick<Anthropic, 'messages'>; openai?: Pick<OpenAI, 'responses'>; /** ms before each repeat */ waits?: number[] }

/** Paid tries of one part that gave the shop nothing, before it stops: the shop is not charged for them, Vyra is. */
export const MAX_WASTED = 5
const WAITS = [2_000, 6_000]
/** Two writers one after the other, or one photo, must end before the draft may be claimed again (BUSY_STALE_MS, 6 minutes). */
const TIMEOUT = { listing: 2 * 60_000, photo: 4 * 60_000, check: 40_000 }
const MICRO_PER_CENT = 10_000
/** Booked when no answer came: about what the work costs. */
const ESTIMATE_CENTS = { listing: 5, photo: FALLBACK_CENTS, check: 4 }
const sort = (unit: string): 'listing' | 'photo' | 'check' => (unit.startsWith('check-') ? 'check' : unit === 'listing' ? 'listing' : 'photo')
const micro = (cents: number): number => Math.round(cents * MICRO_PER_CENT)
const estimate = (unit: string): number => micro(ESTIMATE_CENTS[sort(unit)])

export async function needNotPaused(db: PrismaClient): Promise<void> {
  const account = await db.studioAccount.findUnique({ where: { id: 1 }, select: { pausedAt: true } })
  if (account?.pausedAt) throw new WebsiteError(503, 'The Studio is paused for now. Your photos are kept and you were not charged. Please try again later.')
}

export async function needTriesLeft(db: PrismaClient, draftId: number, unit: Unit): Promise<void> {
  // The draft is claimed, so nothing of it can still be on its way: these were cut off by a stop of the server.
  for (const u of [unit, checkOf(unit)]) await db.studioAttempt.updateMany({ where: { draftId, unit: u, outcome: 'STARTED' }, data: { outcome: 'UNKNOWN', estimated: true, costMicroUsd: estimate(u), reason: 'stopped', endedAt: new Date() } })
  const last = await db.studioAttempt.findFirst({ where: { draftId, unit, outcome: 'DELIVERED' }, orderBy: { id: 'desc' }, select: { id: true } })
  const wasted = await db.studioAttempt.count({ where: { draftId, unit, id: { gt: last?.id ?? 0 }, outcome: { in: ['UNUSED', 'UNKNOWN'] } } })
  if (wasted >= MAX_WASTED) throw new WebsiteError(409, `The AI tried this ${unit === 'listing' ? 'description' : 'picture'} ${MAX_WASTED} times and it did not work. You were not charged for it. Reject this one and add the product again with other photos.`)
}

type Failure = { outcome: StudioOutcome; reason: string; again: boolean }
/** What an error says about the work: not done (and not paid for), or not known. */
export function readFailure(error: unknown): Failure {
  const status = error instanceof OpenAI.APIError || error instanceof Anthropic.APIError ? error.status : undefined
  if (typeof status !== 'number') return { outcome: 'UNKNOWN', reason: error instanceof OpenAI.APIConnectionTimeoutError || error instanceof Anthropic.APIConnectionTimeoutError ? 'timeout' : 'connection', again: false }
  const reason = `http-${status}`
  if (status === 429 || status === 503 || status === 529) {
    // An empty account answers 429 too, and waiting does not fill it.
    const empty = (error as { code?: unknown }).code === 'insufficient_quota'
    return { outcome: 'REFUSED', reason: empty ? 'no-money' : reason, again: !empty }
  }
  return status < 500 ? { outcome: 'REFUSED', reason, again: false } : { outcome: 'UNKNOWN', reason, again: false }
}

type Answer = { _request_id?: string | null; id?: string }
type Work<T> = { provider: 'openai' | 'anthropic'; model: string; ask: () => PromiseLike<T>; cents: (answer: T) => number | null }

export function meter(db: PrismaClient, draftId: number, unit: Unit | CheckUnit, given: ProviderClients = {}) {
  let spent = 0
  let answered: number | null = null // the last one that was answered: the only one that can be delivered
  const waits = given.waits ?? (sort(unit) === 'check' ? WAITS.slice(0, 1) : WAITS)
  const timeout = TIMEOUT[sort(unit)]

  async function record<T extends Answer>(w: Work<T>): Promise<T> {
    for (let turn = 0; ; turn++) {
      const { id } = await db.studioAttempt.create({ data: { draftId, unit, provider: w.provider, model: w.model }, select: { id: true } })
      const end = async (data: Prisma.StudioAttemptUpdateInput & { costMicroUsd: number }) => {
        spent += data.costMicroUsd
        await db.studioAttempt.update({ where: { id }, data: { ...data, endedAt: new Date() } })
      }
      let answer: T
      try {
        answer = await w.ask()
      } catch (error) {
        const f = readFailure(error)
        const unknown = f.outcome === 'UNKNOWN'
        await end({ outcome: f.outcome, reason: f.reason, costMicroUsd: unknown ? estimate(unit) : 0, estimated: unknown, requestId: (error as { requestID?: string | null }).requestID ?? null })
        if (!f.again || turn >= waits.length) throw error
        await new Promise((r) => setTimeout(r, waits[turn]))
        continue
      }
      const cents = w.cents(answer)
      await end({ outcome: 'UNUSED', costMicroUsd: cents === null ? estimate(unit) : micro(cents), estimated: cents === null, requestId: answer._request_id ?? answer.id ?? null })
      answered = id
      return answer
    }
  }

  const openai = (cents: (r: OpenAI.Responses.Response) => number | null): Pick<OpenAI, 'responses'> => {
    const client = given.openai ?? new OpenAI({ maxRetries: 0, timeout })
    const create = (body: OpenAI.Responses.ResponseCreateParamsNonStreaming) => record({ provider: 'openai', model: String(body.model), ask: () => client.responses.create(body), cents })
    return { responses: { create } } as unknown as Pick<OpenAI, 'responses'>
  }
  const claude = (): Pick<Anthropic, 'messages'> => {
    const client = given.claude ?? new Anthropic({ maxRetries: 0, timeout })
    const create = (body: Anthropic.MessageCreateParamsNonStreaming) =>
      record({ provider: 'anthropic', model: body.model, ask: () => client.messages.create(body), cents: (m) => m.usage.input_tokens * CLAUDE.input + m.usage.output_tokens * CLAUDE.output })
    return { messages: { create } } as unknown as Pick<Anthropic, 'messages'>
  }
  const has = (name: 'claude' | 'openai') => Boolean(given.claude || given.openai ? given[name] : process.env[name === 'claude' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'])

  return {
    /** The clients the writer and the photo maker use instead of their own. */
    forListing: () => ({
      ...(has('claude') ? { client: claude() } : {}),
      ...(has('openai') ? { openai: openai((r) => (r.usage ? r.usage.input_tokens * GPT.input + r.usage.output_tokens * GPT.output : null)) } : {}),
    }),
    forPhoto: () => (has('openai') ? { client: openai((r) => photoCostCents(r.usage, r.tool_usage?.image_gen)) } : {}),
    spentMicroUsd: () => spent,
    /** In the transaction that saves and charges the result. */
    delivered: async (tx: Prisma.TransactionClient | PrismaClient) => {
      if (answered !== null) await tx.studioAttempt.update({ where: { id: answered }, data: { outcome: 'DELIVERED' } })
    },
  }
}

export type CostReport = {
  tries: Record<StudioOutcome, number>
  costUsd: number
  /** The part of the cost that is an estimate. */
  estimatedUsd: number
  /** Paid for, and the shop got nothing. */
  wastedUsd: number
  /** Of the cost: the second look at each result (ZP-1623). */
  checksUsd: number
  /** Results the shop got, and those it paid credits for; the others were free corrections. */
  delivered: number
  charged: number
  creditsCharged: number
  /** Credits taken for a part with no delivered try behind it, as "draft 12, photo-0". Must be empty with real AI. */
  unmatched: string[]
}
/** One business's tries against its credits. `from` and `to` in UTC. */
export async function readCosts(db: PrismaClient, from: Date, to: Date): Promise<CostReport> {
  const when = { gte: from, lt: to }
  const [tries, charges] = await Promise.all([db.studioAttempt.findMany({ where: { startedAt: when } }), db.studioEntry.findMany({ where: { createdAt: when, kind: 'CHARGE' } })])
  // Any time, because work can start just before the end of a month and be charged just after it.
  const behind = await db.studioAttempt.groupBy({ by: ['draftId', 'unit'], where: { outcome: 'DELIVERED', draftId: { in: [...new Set(charges.flatMap((c) => c.draftId ?? []))] } } })
  const has = new Set(behind.map((d) => `draft ${d.draftId}, ${d.unit}`))
  const usd = (rows: typeof tries) => rows.reduce((n, t) => n + t.costMicroUsd, 0) / 1e6
  const count = (o: StudioOutcome) => tries.filter((t) => t.outcome === o).length
  return {
    tries: { STARTED: count('STARTED'), DELIVERED: count('DELIVERED'), UNUSED: count('UNUSED'), REFUSED: count('REFUSED'), UNKNOWN: count('UNKNOWN') },
    costUsd: usd(tries), estimatedUsd: usd(tries.filter((t) => t.estimated)), wastedUsd: usd(tries.filter((t) => t.outcome !== 'DELIVERED')),
    checksUsd: usd(tries.filter((t) => sort(t.unit) === 'check')),
    delivered: tries.filter((t) => t.outcome === 'DELIVERED' && sort(t.unit) !== 'check').length, charged: charges.length, creditsCharged: charges.reduce((n, c) => n - c.held, 0),
    unmatched: [...new Set(charges.map((c) => `draft ${c.draftId}, ${c.unit}`).filter((x) => !has.has(x)))],
  }
}
