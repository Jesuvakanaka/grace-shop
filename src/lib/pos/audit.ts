import type { Prisma } from '@prisma/client'
import type { Session } from '@/lib/auth'
import { currentShopKey } from '@/lib/shop-key'
import { posEnabled } from './access'

type Change = {
  action: 'PRICE_CHANGED' | 'TILL_CLOSED' | 'STOCK_ADJUSTED' | 'REFUND'
  reference: string
  reason: string
  before: Prisma.InputJsonObject
  after: Prisma.InputJsonObject
}

export function identity(session: Session) {
  const shopKey = currentShopKey()
  if (session.shop !== shopKey) throw new Error('Sign in to this shop again')
  return { shopKey, actor: session.username, actorId: session.userId, role: session.role }
}

// Only server-selected values belong here. Never pass the request body, notes or evidence.
export async function recordOwnerChange(tx: Prisma.TransactionClient, session: Session | undefined, event: Change) {
  if (!posEnabled()) return
  if (session?.role !== 'OWNER') throw new Error('Owner approval required')
  await tx.posAuditEvent.create({ data: { ...event, ...identity(session) } })
}
