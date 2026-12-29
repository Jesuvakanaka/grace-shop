// ZP-1552: a new sign-in link for an owner who forgot their password. For the person at Vyra who has checked, by a call to the
// number Vyra already knows, that it is really the owner. The old password works until the owner chooses a new one.
//   npx tsx server/new-login.ts <business id> <sign-in name> <phone> <who>
import { PrismaClient } from '@prisma/client'
import { newLink } from '../src/lib/team/service'
import { readDirectory } from './directory'

async function main() {
  const [id, username, phone, who] = process.argv.slice(2)
  const entry = readDirectory(process.env).find((b) => b.id === id)
  if (!entry || !username || !phone || !who?.trim()) throw new Error('Use: <business id> <sign-in name> <phone> <who>')
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try {
    const user = await db.user.findUnique({ where: { username } })
    if (!user) throw new Error(`${id} has nobody with that sign-in name.`)
    const { token, phone: to } = await newLink(db, user.id, phone, `vyra: ${who.trim()}`, true)
    console.log(`Send this to ${to} only. It works once, for 3 days:\nhttps://${entry.office}/join#${token}`)
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
