// ZP-1668: whom Vyra must write to today, with the words ready. For a person at Vyra; this program sends nothing.
//   npx tsx server/messages.ts list
//   npx tsx server/messages.ts <message, e.g. msasa-12> sent <who>
//   npx tsx server/messages.ts <message> failed <what went wrong> <who>
//   VYRA_NOTICE_OUTBOX=/tmp/outbox.jsonl npx tsx server/messages.ts deliver   a pretend sender: tries, waits and hand-overs as the real one would, into a file
// It prints owners' phone numbers: run it where only you can see it, and do not copy the list into Linear or a chat.
import { PrismaClient } from '@prisma/client'
import { handList } from '../src/lib/plans/hand-list'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { deliverDue, maskAddress, type Sender } from '../src/lib/plans/delivery'
import { noteTold } from '../src/lib/plans/message-store'
import { readDirectory, type DirectoryEntry } from './directory'

async function withDb<T>(entry: DirectoryEntry, work: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try { return await work(db) } finally { await db.$disconnect() }
}
/** Writes each message once into a file, by its key, also after this program was started again. No address is written whole. */
function pretendSender(file: string): Sender {
  const has = (key: string) => existsSync(file) && readFileSync(file, 'utf8').split('\n').some((l) => { try { return (JSON.parse(l) as { key?: string }).key === key } catch { return false } })
  return {
    channel: 'email',
    async send(n) { if (!has(n.key)) appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), business: n.business, key: n.key, to: maskAddress(n.to), subject: n.subject })}\n`); return { ok: true } },
    async check(n) { return has(n.key) ? 'delivered' : 'not-delivered' },
  }
}
async function show(b: DirectoryEntry, db: PrismaClient): Promise<number> {
  const { count, lines } = await handList(db, b)
  for (const l of lines) console.log(l)
  return count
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
