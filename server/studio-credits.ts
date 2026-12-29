// ZP-1666: writes Studio credits for one business, after somebody at Vyra has checked the money. There is no way to do this
// from the app. The reference is the payment's own number: the same one is never counted twice.
//   npx tsx server/studio-credits.ts <business id> <fund|refund|reversal> <credits> <reference> <who>
import { PrismaClient } from '@prisma/client'
import { post, readBalance, replay } from '../src/lib/studio/credits'
import { readDirectory } from './directory'

const KIND = { fund: 'FUND', refund: 'REFUND', reversal: 'REVERSAL' } as const
async function main() {
  const [id, what, credits, reference, who] = process.argv.slice(2)
  const entry = readDirectory(process.env).find((b) => b.id === id)
  if (!entry || !Object.hasOwn(KIND, what) || !/^\d+$/.test(credits ?? '') || !reference?.trim() || !who?.trim()) throw new Error('Use: <business id> <fund|refund|reversal> <credits> <reference> <who>')
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try {
    const { repeated } = await post(db, KIND[what as keyof typeof KIND], Number(credits), `${what}-${reference.trim()}`, who.trim())
    const b = await readBalance(db), r = await replay(db)
    if (r.available !== b.available || r.held !== b.held) throw new Error('The balance does not match its journal. Stop and look at it.')
    console.log(`${repeated ? 'Already written before; nothing changed. ' : ''}${id}: ${b.available} credits, ${b.held} set aside.`)
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => { console.error(e instanceof Error && !e.name.startsWith('PrismaClient') ? e.message : 'The database refused.'); process.exit(1) })
