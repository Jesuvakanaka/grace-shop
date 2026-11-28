// ZP-1131 Quick post: one content idea with a post per ticked channel, each sent for approval. OWNER only.
// Body { productId, tag, showPrice, line, channels, imageKey? }. Nothing is published here.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { quickSend } from '@/lib/marketing/quick-db'
import { errorResponse, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await quickSend(prisma, await readJson(request), auth.session.username, { host: request.headers.get('host') }), { status: 201 })
  } catch (error) {
    return errorResponse(error, 'send quick post')
  }
}
