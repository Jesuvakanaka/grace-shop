// ZP-1674: gives a business that is already running one more website, or its first one. The products stay as they are.
// Add its address to VYRA_DIRECTORY first, run this, then start the server with the new directory. A second run changes nothing.
//   npx tsx server/new-website.ts <business id> '{"id":"tech","name":"Msasa Tech","tagline":"","sells":"other"}'
import { PrismaClient } from '@prisma/client'
import { addWebsite, type NewWebsite } from '../src/lib/websites/new-website'
import { readDirectory } from './directory'

async function main() {
  const [id, json] = process.argv.slice(2)
  const w = JSON.parse(json ?? 'null') as NewWebsite | null
  if (!id || !w?.id || !w.name?.trim() || !['fashion', 'other'].includes(w.sells)) throw new Error('Use: <business id> {"id","name","sells":"fashion" or "other"}')
  const entry = readDirectory(process.env).find((b) => b.id === id)
  if (!entry) throw new Error(`${id} is not in VYRA_DIRECTORY.`)
  if (!Object.hasOwn(entry.websites, w.id)) throw new Error(`${w.id} has no address in VYRA_DIRECTORY.`)
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try {
    const r = await addWebsite(db, w)
    console.log(!r.made ? `${id}: has this website already. Nothing was changed.` : `${id}: ${w.name.trim()} is made.${r.kept ? ` The first website keeps its ${r.kept} product(s).` : ''} It is private: the owner chooses what it shows, and opens it.`)
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
