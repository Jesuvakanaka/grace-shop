// ZP-1666, ZP-1675: the owner asks for more credits. Asking moves no money and adds nothing: somebody at Vyra checks the money
// and adds them (server/studio-credits.ts). Server only. One request at a time, so asking twice is one request.
import type { Prisma, PrismaClient } from '@prisma/client'
import { WebsiteError } from '@/lib/website/error'
import { ASK_MAX, ASK_STEP, usdOf, type CreditRequest } from './prices'

export async function openRequest(db: PrismaClient | Prisma.TransactionClient): Promise<CreditRequest | null> {
  const r = await db.studioCreditRequest.findFirst({ where: { endedAt: null } })
  if (!r) return null
  const bill = await db.vyraBill.findUnique({ where: { creditRequestId: r.id }, select: { number: true, entries: { where: { kind: 'SAID_PAID' }, take: 1, select: { id: true } } } })
  return { id: r.id, credits: r.credits, usd: usdOf(r.credits), at: r.createdAt.toISOString(), bill: bill?.number ?? null, saidPaid: !!bill?.entries.length }
}
export async function askForCredits(db: PrismaClient, credits: unknown, actor: string): Promise<void> {
  if (typeof credits !== 'number' || !Number.isInteger(credits) || credits < ASK_STEP || credits > ASK_MAX || credits % ASK_STEP) throw new WebsiteError(400, `Ask for ${ASK_STEP} to ${ASK_MAX.toLocaleString('en')} credits, in hundreds.`, { field: 'credits' })
  const open = await openRequest(db)
  if (open?.credits === credits) return
  if (open) throw new WebsiteError(409, `You already asked for ${open.credits.toLocaleString('en')} credits. Take that back first.`)
  try {
    await db.studioCreditRequest.create({ data: { credits, askedBy: actor } })
  } catch (error) {
    if ((error as { code?: string }).code !== 'P2002') throw error
    if ((await openRequest(db))?.credits !== credits) throw new WebsiteError(409, 'Somebody just asked for another number. Look again.')
  }
}
export const takeBack = async (db: PrismaClient): Promise<void> => void (await db.studioCreditRequest.updateMany({ where: { endedAt: null }, data: { endedAt: new Date(), ending: 'TAKEN_BACK' } }))
/** After the credits were added. Only the same number answers a request; otherwise it stays, and Vyra is told. */
export async function answerRequest(db: PrismaClient | Prisma.TransactionClient, credits: number): Promise<number | null> {
  const open = await openRequest(db)
  if (!open) return null
  if (open.credits !== credits) return open.credits
  await db.studioCreditRequest.updateMany({ where: { id: open.id, endedAt: null }, data: { endedAt: new Date(), ending: 'ADDED' } })
  return null
}
