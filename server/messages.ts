// ZP-1668: whom Vyra must write to today, with the words ready. For a person at Vyra; this program sends nothing.
//   npx tsx server/messages.ts list
//   npx tsx server/messages.ts <message, e.g. msasa-12> sent <who>
//   npx tsx server/messages.ts <message> failed <what went wrong> <who>
//   VYRA_NOTICE_OUTBOX=/tmp/outbox.jsonl npx tsx server/messages.ts deliver   a pretend sender: tries, waits and hand-overs as the real one would, into a file
// It prints owners' phone numbers: run it where only you can see it, and do not copy the list into Linear or a chat.
import { PrismaClient } from '@prisma/client'
import { letter } from '../src/lib/plans/messages'
import { appendFileSync } from 'node:fs'
import { deliverDue, maskAddress, type Sender } from '../src/lib/plans/delivery'
import { CALL_AFTER, noteTold, syncMessages } from '../src/lib/plans/message-store'
import { readDirectory, type DirectoryEntry } from './directory'

async function withDb<T>(entry: DirectoryEntry, work: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try { return await work(db) } finally { await db.$disconnect() }
}
/** Writes each message once into a file, by its key. No address is written whole. */
function pretendSender(file: string): Sender {
  const seen = new Set<string>()
  return { channel: 'email', async send(n) { if (!seen.has(n.key)) { seen.add(n.key); appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), business: n.business, key: n.key, to: maskAddress(n.to), subject: n.subject })}\n`) } return { ok: true } } }
}
async function show(b: DirectoryEntry, db: PrismaClient): Promise<number> {
  const due = await syncMessages(db, b.websites)
  // What the owner does not want outside the app is not for a person to send either.
  const open = await db.ownerMessage.findMany({ where: { OR: [{ key: { in: due.map((m) => m.key) } }, { kind: 'support' }], sentAt: null, skippedAt: null }, orderBy: { id: 'asc' } })
  if (!open.length) return 0
  const owner = await db.user.findFirst({ where: { role: 'OWNER', active: true }, orderBy: { id: 'asc' }, select: { fullName: true, phone: true } })
  for (const m of open) {
    const text = letter(owner?.fullName.split(' ')[0] || 'there', m), phone = owner?.phone?.replace(/\D/g, '')
    console.log(`\n${b.id}-${m.id} | ${b.name} | ${owner?.fullName ?? 'NO OWNER'} | ${m.seenAt ? 'seen in the app' : 'not seen in the app'}`)
    if (m.escalatedAt) console.log(`  A PERSON MUST TAKE OVER: ${m.escalatedWhy}`)
    else if (m.nextTryAt && m.nextTryAt > new Date()) console.log(`  The program tries again by itself after ${m.nextTryAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`)
    if (m.tries) console.log(`  ${m.tries >= CALL_AFTER ? 'CALL THE OWNER' : 'TRY AGAIN'}: failed ${m.tries} time(s), last: ${m.lastProblem}`)
    console.log(text.split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n'))
    if (m.kind === 'review') console.log(`  After sending, also write it down with: server/plans.ts ${b.id} <website> notice`)
    console.log(phone ? `  https://wa.me/${phone}?text=${encodeURIComponent(text)}` : '  NO NUMBER: the owner has given none. Use the contact in your own records.')
  }
  return open.length
}
async function main() {
  const [what, how, ...rest] = process.argv.slice(2), businesses = readDirectory(process.env)
  if (what === 'list' && !how) {
    let count = 0
    // One business that cannot be read must not hide the others.
    for (const b of businesses) await withDb(b, (db) => show(b, db)).then((n) => { count += n }, () => { process.exitCode = 1; console.log(`\n${b.id}: COULD NOT BE READ`) })
    return console.log(`\n${count} message(s) to send.`)
  }
  if (what === 'deliver' && !how) {
    // Only a pretend sender exists: it writes what it would send into a file on this machine. A real one needs an account,
    // its cost and Michael's yes, and then its own few lines here. Without VYRA_NOTICE_OUTBOX nothing is sent at all.
    const file = process.env.VYRA_NOTICE_OUTBOX?.trim()
    if (!file) throw new Error('No sender is set up, so nothing is sent. To try it with a pretend sender, set VYRA_NOTICE_OUTBOX to a file on this machine.')
    const sender = pretendSender(file)
    for (const b of businesses) await withDb(b, (db) => deliverDue(db, b, sender)).then((r) => console.log(`${b.id}: ${JSON.stringify(r)}`), () => { process.exitCode = 1; console.log(`${b.id}: COULD NOT BE READ`) })
    return console.log(`Written to ${file}. Nothing left this machine.`)
  }
  const m = /^(.+)-(\d{1,9})$/.exec(what ?? ''), entry = businesses.find((b) => b.id === m?.[1])
  if (!m || !entry || !((how === 'sent' && rest.length === 1) || (how === 'failed' && rest.length === 2)) || rest.some((r) => !r.trim())) throw new Error('Use: list, deliver, or <message> sent <who>, or <message> failed <what went wrong> <who>. See the top of server/messages.ts.')
  await withDb(entry, (db) => noteTold(db, Number(m[2]), how as 'sent', rest.at(-1)!.trim(), how === 'failed' ? rest[0].trim() : ''))
  console.log(`${what}: written down as ${how}.`)
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
