// ZP-1131 Quick post: make a Meta ad draft from the simple choices and send it for approval. OWNER only.
// Body { productId, tag, showPrice, line, goal, where, audience, dailyUsd, days, imageKeys? }.
// Nothing is created on Meta and nothing is spent here: approval, create paused and Start stay in the Ads tab.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { quickAdvert } from '@/lib/marketing/quick-db'
import { errorResponse, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await quickAdvert(prisma, await readJson(request), auth.session.username, { host: request.headers.get('host') }), { status: 201 })
  } catch (error) {
    return errorResponse(error, 'make quick advert')
  }
}
