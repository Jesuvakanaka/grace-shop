import type { PaymentChannel, Prisma } from '@prisma/client'
import type { Session } from '@/lib/auth'
import db from '@/lib/db'
import { currentShopKey } from '@/lib/shop-key'
import { shopDayDate } from '@/lib/shop-day'
import { shopToday } from '@/lib/shop-day-db'
import { postInTransaction } from './journal'
import { propose, type Line } from './postings'

export const ledgerCode = {
  CASH: 'till', BANK: 'bank', ECOCASH: 'wallet', CARD_CLEARING: 'cardClearing', CREDIT: 'receivables',
} as const satisfies Record<PaymentChannel, Line['account']>

export const available = ['till', 'bank', 'wallet'] as const
type Fund = typeof available[number]
const accounts = [...available, 'cardClearing'] as const

function owner(actor: Session) {
  const shop = currentShopKey()
  if (actor.shop !== shop || actor.role !== 'OWNER') throw new Error('Owner required')
  return shop
}

// One statement keeps opening and closing figures on the same snapshot.
async function balances(tx: Prisma.TransactionClient, shop: string, day: string) {
  const date = shopDayDate(day)
  const sums = await tx.$queryRaw<{code: string; opening: bigint; movement: bigint}[]>`
    SELECT l.code,
      COALESCE(SUM(CASE WHEN l.side='debit' THEN l.cents ELSE -l.cents END)
        FILTER (WHERE e."businessDay" < ${date}),0)::bigint AS opening,
      COALESCE(SUM(CASE WHEN l.side='debit' THEN l.cents ELSE -l.cents END)
        FILTER (WHERE e."businessDay" = ${date}),0)::bigint AS movement
    FROM "JournalLine" l JOIN "JournalEntry" e ON e.id=l."entryId" AND e."shopKey"=l."shopKey"
    WHERE l."shopKey"=${shop} AND e.currency='USD' AND e."businessDay" <= ${date}
      AND l.code IN ('till','bank','wallet','cardClearing')
    GROUP BY l.code`
  const rows = accounts.map(code => {
    const { opening, movement } = sums.find(row => row.code === code) ?? { opening: BigInt(0), movement: BigInt(0) }
    return { code, opening, movement, closing: opening + movement }
  })
  const spendable = rows.reduce((sum, row) => row.code === 'cardClearing' ? sum : sum + row.closing, BigInt(0))
  return { rows, spendable }
}

export async function fundsReport(actor: Session, day: string) {
  const shop = owner(actor)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || shopDayDate(day).toISOString().slice(0, 10) !== day) throw new Error('Invalid date')
  return balances(db, shop, day)
}

function fund(value: string): Fund {
  const code = available.find(account => account === value)
  if (!code) throw new Error('Invalid account')
  return code
}

export async function moveFunds(actor: Session, day: string, from: string, destination: string, cents: number, key: string) {
  const shop = owner(actor)
  const to = fund(destination)
  if (!/^[a-f0-9-]{36}$/.test(key)) throw new Error('Invalid request')
  const opening = from === 'opening'
  const sourceEvent = opening ? 'opening:' + to : 'transfer:' + key
  const proposal = opening ? propose({ kind: 'capital', to, cents })
    : propose({ kind: 'transfer', from: fund(from), to, cents })
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(1182, hashtext(${shop}))`
    if (day !== await shopToday(tx)) throw new Error('Refresh the register')
    const prior = await tx.journalEntry.findFirst({ where: { shopKey: shop, sourceEvent, currency: 'USD' } })
    if (!prior && !opening) {
      const { rows } = await balances(tx, shop, day)
      if (!rows.some(row => row.code === from && row.closing >= BigInt(cents))) throw new Error('Insufficient balance')
    }
    return postInTransaction(tx, actor, [{ sourceEvent, day, proposal }])
  })
}
