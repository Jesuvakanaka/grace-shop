// ZP-1131 Quick post: published pieces with photos and the tags that are true for each. OWNER only. GET ?q=
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { listQuickPieces } from '@/lib/marketing/quick-db'
import { errorResponse } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ pieces: await listQuickPieces(prisma, { q: new URL(request.url).searchParams.get('q') }) })
  } catch (error) {
    return errorResponse(error, 'list quick post pieces')
  }
}
