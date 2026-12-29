// ZP-991: how much photo and video storage the business uses. Server only. Listing a big shop's files takes a moment, so the
// answer is kept for an hour.
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { imageLocation } from './location'

type Lister = { bucket(name: string): { getFiles(o: object): Promise<[{ metadata: { size?: string | number } }[], ...unknown[]]> } }
const KEEP_MS = 60 * 60_000
const known = new Map<string, { bytes: number; at: number }>()

export async function storageBytes(env: Record<string, string | undefined> = process.env, client?: Lister): Promise<number> {
  const { dir, bucket } = imageLocation(env), gcs = (env.GRACE_IMAGE_STORAGE || 'local').trim().toLowerCase() === 'gcs'
  const key = gcs ? `gs://${bucket}` : dir, was = known.get(key)
  if (was && Date.now() - was.at < KEEP_MS) return was.bytes
  let bytes = 0
  if (gcs) {
    const storage = client ?? (new (await import('@google-cloud/storage')).Storage() as unknown as Lister)
    const [files] = await storage.bucket(bucket).getFiles({ autoPaginate: true, fields: 'items(name,size),nextPageToken' })
    for (const f of files) bytes += Number(f.metadata.size ?? 0)
  } else {
    const files = await readdir(dir, { recursive: true, withFileTypes: true }).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e })
    for (const f of files) if (f.isFile()) bytes += (await stat(path.join(f.parentPath, f.name)).catch(() => null))?.size ?? 0
  }
  known.set(key, { bytes, at: Date.now() })
  return bytes
}
