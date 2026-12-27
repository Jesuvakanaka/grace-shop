// ZP-975: where pictures and videos live. Server only (keys.ts is also used in the browser).
import path from 'node:path'
import { currentBusiness } from '@/lib/business-context'

/** Where pictures and videos live. ZP-975: a business's own folder or bucket, and never the shared one if it is missing. */
export function imageLocation(env: Record<string, string | undefined>): { dir: string; bucket: string } {
  const business = currentBusiness()
  if (business) {
    const kind = (env.GRACE_IMAGE_STORAGE || 'local').trim().toLowerCase()
    if (kind === 'gcs' ? !business.imageBucket : !business.imageDir) throw new Error('This business has no photo storage.')
    return { dir: business.imageDir ?? '', bucket: business.imageBucket ?? '' }
  }
  return { dir: env.GRACE_IMAGE_DIR || path.join(process.cwd(), '.data', 'uploads'), bucket: env.GRACE_IMAGE_BUCKET?.trim() ?? '' }
}
