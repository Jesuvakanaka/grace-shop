// ZP-1674: everything the Studio finished for a business, as one ZIP: the photos as JPEG and a list of the products. Server
// only. Written straight to the answer, one photo in memory at a time. The photos are compressed already, so they are only stored.
import { crc32 } from 'node:zlib'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import { parseListingDraft } from '@/lib/ai/listing'
import { toCsv } from '@/lib/insights/csv'
import type { ImageStorage } from '@/lib/storage/images'

/** Far under the 4 GB and 65,535 files that a plain ZIP can hold. */
export const ARCHIVE_MAX = 2000

type File = { name: string; data: Buffer }

/** A plain ZIP (no compression, UTF-8 names), made as it is read. */
export async function* zip(files: AsyncIterable<File>, now = new Date()): AsyncGenerator<Buffer> {
  const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1)
  const date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate()
  const list: Buffer[] = []
  let at = 0
  for await (const { name, data } of files) {
    const n = Buffer.from(name)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(0, 4)
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8); common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(data.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(n.length, 22)
    yield Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, n])
    yield data
    const end = Buffer.alloc(14)
    end.writeUInt32LE(at, 10)
    list.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, end, n]))
    at += 30 + n.length + data.length
  }
  const index = Buffer.concat(list)
  const last = Buffer.alloc(22)
  last.writeUInt32LE(0x06054b50, 0); last.writeUInt16LE(list.length, 8); last.writeUInt16LE(list.length, 10)
  last.writeUInt32LE(index.length, 12); last.writeUInt32LE(at, 16)
  yield index
  yield last
}

const slug = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** Only work the owner approved, as it was approved. Their own reference photos are not in it. */
export async function* archiveFiles(db: PrismaClient, storage: ImageStorage): AsyncGenerator<File> {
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
