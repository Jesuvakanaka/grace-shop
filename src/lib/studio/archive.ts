// ZP-1674: everything the Studio finished for a business, as one ZIP: the photos as JPEG and a list of the products. Server
// only. Written straight to the answer (src/lib/zip.ts).
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import { parseListingDraft } from '@/lib/ai/listing'
import { toCsv } from '@/lib/insights/csv'
import type { ImageStorage } from '@/lib/storage/images'
import type { ZipFile } from '@/lib/zip'

/** Far under the 4 GB and 65,535 files that a plain ZIP can hold. */
export const ARCHIVE_MAX = 2000

const slug = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** Only work the owner approved, as it was approved. Their own reference photos are not in it. */
export async function* archiveFiles(db: PrismaClient, storage: ImageStorage): AsyncGenerator<ZipFile> {
  const drafts = await db.captureDraft.findMany({ where: { status: 'APPROVED' }, orderBy: { id: 'desc' }, take: ARCHIVE_MAX })
  const rows: (string | number | null)[][] = []
  for (const d of drafts) {
    const l = parseListingDraft(d.listing, [])
    const folder = [String(d.id).padStart(4, '0'), slug(l.publicName)].filter(Boolean).join('-')
    let n = 0
    for (const key of [...new Set(d.imageMode === 'AI' ? d.generatedKeys.filter(Boolean) : d.ownKeys)]) {
      const stored = await storage.get(key)
      if (!stored) continue
      const data = await sharp(Buffer.from(await new Response(stored.stream).arrayBuffer())).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer()
      yield { name: `${folder}/${++n}.jpg`, data }
    }
    rows.push([folder, l.publicName, l.description, d.sellingPriceUsd, l.colours, l.sizes, l.fabric, l.care, n])
  }
  yield { name: 'products.csv', data: Buffer.from(toCsv(['Folder', 'Name', 'Description', 'Price USD', 'Colours', 'Sizes', 'Fabric', 'Care', 'Photos'], rows)) }
}
