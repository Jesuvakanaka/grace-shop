// ZP-1558: GET -> a ZIP of everything the business has here; ?photos=1 adds its photos and videos. OWNER only; 404 on a single-shop server.
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { exportFiles, readBusiness } from '@/lib/business-export/export'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { getImageStorage } from '@/lib/storage/images'
import { getVideoStorage } from '@/lib/storage/videos'
import { errorResponse, notFound } from '@/lib/website/http'
import { zipResponse } from '@/lib/zip'

export const maxDuration = 3600

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business) return notFound('Download')
  try {
    const photos = new URL(request.url).searchParams.get('photos') === '1'
    const read = await readBusiness(prisma, auth.session.username, photos)
    return zipResponse(exportFiles(read, getImageStorage(), getVideoStorage()), `${business.id}-${photos ? 'everything' : 'tables'}-${new Date().toISOString().slice(0, 10)}.zip`)
  } catch (error) {
    return errorResponse(error, 'download the business')
  }
}
