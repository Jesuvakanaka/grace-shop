// ZP-1131 Quick post: the tagged photo (JPEG) or the slideshow clip (MP4), made now and sent back as a download.
// OWNER only. Body { productId, tag, showPrice, line, kind: 'photo' | 'clip', imageKeys? }. Nothing is stored or posted.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { quickMedia } from '@/lib/marketing/quick-db'
import { WebsiteError, errorResponse, readJson } from '@/lib/website/http'

// A clip takes about 15 to 20 seconds of computer time.
export const maxDuration = 120

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const m = await quickMedia(prisma, await readJson(request), auth.session.username)
    return new NextResponse(new Uint8Array(m.bytes), {
      status: 200,
      headers: { 'Content-Type': m.contentType, 'Content-Disposition': `attachment; filename="${m.fileName}"`, 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    if (error instanceof WebsiteError) return errorResponse(error, 'make quick post media')
    console.error('[marketing] quick media failed:', error)
    return NextResponse.json({ error: 'The photo or clip could not be made just now. Try again in a moment.' }, { status: 502 })
  }
}
