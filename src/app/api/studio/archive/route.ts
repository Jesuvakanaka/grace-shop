// ZP-1674: GET -> a ZIP of the photos and descriptions the Studio finished and the owner approved. OWNER only; 404 where there is no Studio.
import prisma from '@/lib/db'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { getImageStorage } from '@/lib/storage/images'
import { archiveFiles } from '@/lib/studio/archive'
import { creditsOn } from '@/lib/studio/credits'
import { notFound } from '@/lib/website/http'
import { zipResponse } from '@/lib/zip'

export const maxDuration = 300

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!creditsOn()) return notFound('Studio')
  return zipResponse(archiveFiles(prisma, getImageStorage()), `studio-photos-${new Date().toISOString().slice(0, 10)}.zip`)
}
