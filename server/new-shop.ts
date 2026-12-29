// ZP-975: fills a new, empty business database: its websites and its owner's login. Run once, after server/migrate.ts.
//   VYRA_SHOP='{"id":"msasa","owner":{"username":"owner","fullName":"Tendai Moyo"},"websites":[{"id":"style","name":"Msasa Style","tagline":"","sells":"fashion"}]}'
//   VYRA_OWNER_PASSWORD   from the secret store, at least 12 characters; never written anywhere else
// Websites may be added later with server/new-website.ts. It leaves a database that already has a person or a website as it is, so every release may run it.
import { PrismaClient } from '@prisma/client'
import * as bcrypt from 'bcryptjs'
import { readDirectory } from './directory'

type Shop = { id: string; owner: { username: string; fullName: string }; websites: { id: string; name: string; tagline?: string; sells: 'fashion' | 'other' }[] }

async function main() {
  const shop = JSON.parse(process.env.VYRA_SHOP ?? 'null') as Shop | null
  const password = process.env.VYRA_OWNER_PASSWORD ?? ''
  if (!shop?.id || !shop.owner?.username?.trim() || !shop.owner.fullName?.trim() || !Array.isArray(shop.websites)) throw new Error('VYRA_SHOP needs id, owner and websites (an empty list for none).')
  if (password.length < 12) throw new Error('VYRA_OWNER_PASSWORD must have at least 12 characters.')
  const entry = readDirectory(process.env).find((b) => b.id === shop.id)
  if (!entry) throw new Error(`${shop.id} is not in VYRA_DIRECTORY.`)
  const wanted = Object.keys(entry.websites).sort().join(), given = shop.websites.map((w) => w.id).sort().join()
  if (wanted !== given) throw new Error(`The websites must be the ones in VYRA_DIRECTORY: ${wanted || 'none'}.`)
  if (shop.websites.some((w) => !w.name?.trim() || !['fashion', 'other'].includes(w.sells))) throw new Error('Every website needs a name, and sells "fashion" or "other".')
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } } })
  try {
    const hash = await bcrypt.hash(password, 12)
    const made = await db.$transaction(async (tx) => {
      if (await tx.user.count() || await tx.website.count()) return false
      await tx.user.create({ data: { username: shop.owner.username.trim(), fullName: shop.owner.fullName.trim(), password: hash, role: 'OWNER' } })
      await tx.website.createMany({ data: shop.websites.map((w, sortOrder) => ({ id: w.id, name: w.name.trim(), tagline: w.tagline?.trim() ?? '', sells: w.sells === 'other' ? 'OTHER' as const : 'FASHION' as const, design: w.sells === 'other' ? 'TECHNOLOGY' as const : 'IMMERSIVE' as const, wholeCatalogue: shop.websites.length === 1, sortOrder, updatedBy: 'set-up' })) })
      return true
    }, { isolationLevel: 'Serializable' })
    console.log(made ? `${shop.id}: ready, with ${shop.websites.length} website(s), still private, and the owner's login.` : `${shop.id} is already set up. Nothing was changed.`)
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
