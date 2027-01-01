// ZP-1668: the list a person at Vyra sends from by hand (server/messages.ts list). It asks the same question as the program
// that sends by itself (outsideNow), so what an owner refused is on neither. It shows the owner's number, because the person
// must write to it: run it where only you can see it. What went wrong earlier is shown without any address or number.
import type { PrismaClient } from '@prisma/client'
import { outsideNow } from './delivery'
import { CALL_AFTER } from './message-store'
import { letter } from './messages'
import { safeWords } from './safe-words'

export async function handList(db: PrismaClient, b: { id: string; name: string; websites: Record<string, string> }, now = new Date()): Promise<{ count: number; lines: string[] }> {
  const { owner, open } = await outsideNow(db, b.websites), lines: string[] = []
  // A try whose end is not known may have arrived. Until the program has asked the sender, a person must not send it too.
  const tries = await db.ownerMessageAttempt.findMany({ where: { messageId: { in: open.map((m) => m.id) } }, orderBy: { id: 'asc' }, select: { messageId: true, outcome: true } })
  const lastOf = new Map(tries.map((t) => [t.messageId, t.outcome]))
  for (const m of open) {
    const doubt = !m.escalatedAt && ['STARTED', 'UNKNOWN'].includes(lastOf.get(m.id) ?? '')
    const text = letter(owner?.fullName.split(' ')[0] || 'there', m), phone = owner?.phone?.replace(/\D/g, '')
    lines.push(`\n${b.id}-${m.id} | ${b.name} | ${owner?.fullName ?? 'NO OWNER'} | ${m.seenAt ? 'seen in the app' : 'not seen in the app'}`)
    if (m.escalatedAt) lines.push(`  A PERSON MUST TAKE OVER: ${m.escalatedWhy}`)
    else if (doubt) lines.push('  DO NOT SEND THIS BY HAND YET: an earlier try may have arrived. The program asks the sender at its next round and then says here what to do.')
    else if (m.nextTryAt && m.nextTryAt > now) lines.push(`  The program tries again by itself after ${m.nextTryAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`)
    if (m.tries) lines.push(`  ${m.tries >= CALL_AFTER ? 'CALL THE OWNER' : 'TRY AGAIN'}: failed ${m.tries} time(s), last: ${safeWords(m.lastProblem ?? '')}`)
    lines.push(text.split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n'))
    if (m.kind === 'review') lines.push(`  After sending, also write it down with: server/plans.ts ${b.id} <website> notice`)
    if (doubt) continue
    lines.push(phone ? `  https://wa.me/${phone}?text=${encodeURIComponent(text)}` : '  NO NUMBER: the owner has given none. Use the contact in your own records.')
  }
  return { count: open.length, lines }
}
