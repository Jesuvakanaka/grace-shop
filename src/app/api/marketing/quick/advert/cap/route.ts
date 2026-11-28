// ZP-1131 Quick post: would this daily amount for these days fit under the monthly spend cap? OWNER only, read only.
// GET ?dailyUsd=1|3|5|10&days=3|7|14
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { advertCapCheck } from '@/lib/marketing/quick-db'
import { errorResponse } from '@/lib/website/http'

export async function GET(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const q = new URL(request.url).searchParams
    return NextResponse.json({ cap: await advertCapCheck(prisma, { dailyUsd: q.get('dailyUsd'), days: q.get('days') }) })
  } catch (error) {
    return errorResponse(error, 'check the spend cap')
  }
}
