// ZP-1667: the owner's agreement, written once and never edited (a database trigger). Server only.
import type { Prisma, PrismaClient } from '@prisma/client'
import { WebsiteError } from '@/lib/website/error'
import { STUDIO_PRICE, STUDIO_TERMS, type Agreement } from './agreement'
import { STUDIO } from './stages'

type Db = PrismaClient | Prisma.TransactionClient
export const studioAgreement: Agreement = { ...STUDIO_TERMS, price: STUDIO_PRICE }

/** Agreed to these words at this price. Another version, or another price, has to be agreed to again. */
export async function hasAgreed(db: Db, service: string, a: Agreement): Promise<boolean> {
  const last = await db.serviceAgreement.findFirst({ where: { service }, orderBy: { id: 'desc' } })
  return last?.version === a.version && last.price === a.price
}
/** `seen` is what was on the owner's screen: a yes to an old price is not a yes to the new one. */
export async function agree(db: PrismaClient, service: string, now: Agreement, seen: { version?: unknown; price?: unknown }, actor: string): Promise<void> {
  if (seen.version !== now.version || seen.price !== now.price) throw new WebsiteError(409, 'The words or the price changed. Read them again.')
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(1667, 1)`
    if (!(await hasAgreed(tx, service, now))) await tx.serviceAgreement.create({ data: { service, version: now.version, price: now.price, agreedBy: actor } })
  })
}
export async function needStudioAgreed(db: Db): Promise<void> {
  if (!(await hasAgreed(db, STUDIO, studioAgreement))) throw new WebsiteError(409, 'The owner has to agree to how AI photos work first. Open "Add with AI".')
}
