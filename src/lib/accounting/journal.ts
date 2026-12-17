import type { Prisma } from '@prisma/client'
// Internal service for trusted source events. No live posting until ZP-1177 sign-off.
import type { Session } from '@/lib/auth'
import db from '@/lib/db'
import { currentShopKey } from '@/lib/shop-key'
import { shopDayDate } from '@/lib/shop-day'
import { chart, type Proposal } from './postings'

type Posting = { sourceEvent: string; day: string } & (
  | { proposal: Pick<Proposal, 'lines' | 'flow'>; reversalOf?: never }
  | { reversalOf: number; proposal?: never }
)

function scope(actor: Session, ownerOnly = false) {
  const shopKey = currentShopKey()
  if (actor.shop !== shopKey || (actor.role !== 'OWNER' && (ownerOnly || actor.role !== 'STAFF'))) {
    throw new Error('Journal access denied')
  }
  return shopKey
}

function monthOf(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || shopDayDate(day).toISOString().slice(0, 10) !== day) {
    throw new Error('Invalid business day')
  }
  return shopDayDate(day.slice(0, 7) + '-01')
}

export async function openPeriod(actor: Session, day: string) {
  const shopKey = scope(actor, true)
  const month = monthOf(day)
  return db.$transaction(async tx => {
    await tx.account.createMany({ data: Object.entries(chart).map(([code, kind]) => ({ shopKey, code, kind })), skipDuplicates: true })
    return tx.accountingPeriod.create({ data: { shopKey, month } })
  })
}

export async function lockPeriod(actor: Session, day: string) {
  const shopKey = scope(actor, true)
  return db.accountingPeriod.update({
    where: { shopKey_month: { shopKey, month: monthOf(day) }, lockedAt: null },
    data: { lockedAt: new Date(), lockedBy: actor.userId },
  })
}

export async function postBatch(actor: Session, postings: readonly Posting[]) {
  return db.$transaction(tx => postInTransaction(tx, actor, postings))
}

export async function postInTransaction(tx: Prisma.TransactionClient, actor: Session, postings: readonly Posting[]) {
  const shopKey = scope(actor)
  if (!postings.length) throw new Error('Empty journal batch')
  // One writer per shop. Concurrent retries see the committed original.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1182, hashtext(${shopKey}))`
  const ids: number[] = []
  for (const post of postings) {
    const { sourceEvent, day, reversalOf } = post
    if (!sourceEvent.trim() || sourceEvent.trim() !== sourceEvent) throw new Error('Invalid source event')
    const month = monthOf(day)
    const businessDay = shopDayDate(day)
    const include = { lines: { orderBy: { position: 'asc' as const } } }
    let proposal = post.proposal
    if (reversalOf !== undefined) {
      scope(actor, true)
      const original = await tx.journalEntry.findFirstOrThrow({ where: { id: reversalOf, shopKey, reversalOf: null }, include })
      proposal = {
        flow: original.flow as Proposal['flow'],
        lines: original.lines.map(line => ({ account: line.code as keyof typeof chart,
          side: line.side === 'credit' ? 'debit' : 'credit', cents: Number(line.cents) })),
      }
    }
    if (!proposal) throw new Error('Missing journal lines')
    const { lines, flow } = proposal
    let balance = BigInt(0)
    const data = lines.map(({ account, side, cents }, position) => {
      if (!Number.isSafeInteger(cents) || cents <= 0 || !Object.hasOwn(chart, account) ||
          (side !== 'debit' && side !== 'credit')) throw new Error('Invalid journal line')
      balance += BigInt(side === 'debit' ? cents : -cents)
      return { position: position + 1, code: account, side, cents: BigInt(cents) }
    })
    if (!data.length || balance !== BigInt(0)) throw new Error('Unbalanced journal')
    const key = { shopKey, currency: 'USD', sourceEvent }
    const existing = await tx.journalEntry.findFirst({ where: key, include })
    if (existing) {
      if (existing.businessDay.getTime() !== businessDay.getTime() || existing.flow !== flow ||
          existing.reversalOf !== (reversalOf ?? null) || existing.lines.length !== data.length ||
          existing.lines.some((l, i) => l.code !== data[i].code || l.side !== data[i].side || l.cents !== data[i].cents)) {
        throw new Error('Conflicting source event')
      }
      ids.push(existing.id)
      continue
    }
    const lineCount = data.length
    const entry = await tx.journalEntry.create({ data: {
      ...key, month, businessDay, actorId: actor.userId, flow, reversalOf, lineCount,
    } })
    await tx.journalLine.createMany({ data: data.map(line => ({ ...line, shopKey, entryId: entry.id, lineCount })) })
    ids.push(entry.id)
  }
  return ids
}
