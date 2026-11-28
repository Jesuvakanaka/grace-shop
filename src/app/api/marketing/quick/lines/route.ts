// ZP-1131 Quick post: three AI one-liners. OWNER only. Body { productId, tag, showPrice, avoid? }.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { quickLines } from '@/lib/marketing/quick-db'
import { WebsiteError, errorResponse, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await quickLines(prisma, await readJson(request), { actor: auth.session.username }))
  } catch (error) {
    if (error instanceof WebsiteError) return errorResponse(error, 'write lines')
    console.error('[marketing] quick lines failed:', error)
    return NextResponse.json({ error: 'The AI could not write lines just now. Try again, or type your own.' }, { status: 502 })
  }
}
