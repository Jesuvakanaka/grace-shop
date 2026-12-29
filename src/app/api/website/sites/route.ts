// ZP-975: a business's websites. OWNER only; 404 on a single-shop server.
//   GET -> { sites }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { errorResponse } from '@/lib/website/http'
import { listWebsites } from '@/lib/websites/service'

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ sites: await listWebsites(prisma) })
  } catch (error) {
    return errorResponse(error, 'list websites')
  }
}
