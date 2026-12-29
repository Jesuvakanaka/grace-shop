// ZP-1674: GET -> a ZIP of the photos and descriptions the Studio finished and the owner approved. OWNER only; 404 where there is no Studio.
import { AsyncLocalStorage } from 'node:async_hooks'
import prisma from '@/lib/db'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { getImageStorage } from '@/lib/storage/images'
import { archiveFiles, zip } from '@/lib/studio/archive'
import { creditsOn } from '@/lib/studio/credits'
import { notFound } from '@/lib/website/http'

export const maxDuration = 300

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  if (!creditsOn()) return notFound('Studio')
  const inside = AsyncLocalStorage.snapshot() // the answer is read after this returns, and must still be this business's
  const parts = zip(archiveFiles(prisma, getImageStorage()))
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      const { done, value } = await inside(() => parts.next())
      if (done) out.close()
      else out.enqueue(value)
    },
    async cancel() { await parts.return(undefined) },
  })
  return new Response(body, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="studio-photos-${new Date().toISOString().slice(0, 10)}.zip"`, 'Cache-Control': 'private, no-store' } })
}
