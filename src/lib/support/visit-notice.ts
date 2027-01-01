// ZP-1557/ZP-1668: the owner is told of every visit by somebody of Vyra, once. The visit row is the truth: a message that
// could not be written when they came in is written the next time anybody looks (the owner's app, the list, a sending round).
// The key is the visit, so doing this twice, or twice at the same moment, still gives one message. Server only.
import type { PrismaClient } from '@prisma/client'

export const visitKey = (id: number): string => `support:visit:${id}`
/** Writes the message of every visit that has none. Returns how many were missing. */
export async function tellOfVisits(db: PrismaClient): Promise<number> {
  const told = await db.ownerMessage.findMany({ where: { kind: 'support' }, select: { key: true } })
  const have = new Set(told.map((m) => m.key))
  const visits = (await db.supportVisit.findMany({ orderBy: { id: 'asc' }, select: { id: true, fullName: true, reason: true, createdAt: true, access: { select: { mayChange: true } } } })).filter((v) => !have.has(visitKey(v.id)))
  if (!visits.length) return 0
  const made = await db.ownerMessage.createMany({ skipDuplicates: true, data: visits.map((v) => ({
    key: visitKey(v.id), kind: 'support', title: 'Somebody from Vyra came in to help', createdAt: v.createdAt,
    text: `${v.fullName} from Vyra opened your shop to help, because you allowed it. The reason they gave: "${v.reason.slice(0, 300)}". ${v.access.mayChange ? 'They may change products and websites; every change is written down.' : 'They can look and cannot change anything.'} They never see your customers, sales or money. You can end this at any time: More, "Help from Vyra".`,
  })) })
  return made.count
}
