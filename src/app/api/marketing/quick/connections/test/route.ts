// ZP-1131 Quick post Connections: the Test button. OWNER only. Body { kind }.
// Checks only what is saved here (connected, key saved, last problem, live switch); never contacts the platform.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { marketingAuth } from '@/lib/marketing/guard'
import { testConnection } from '@/lib/marketing/quick-connections'
import { getSettings } from '@/lib/marketing/settings'
import { asObject, onlyKeys } from '@/lib/marketing/validate'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  try {
    const o = asObject(await readJson(request))
    onlyKeys(o, ['kind'])
    if (typeof o.kind !== 'string') return badRequest('Send the channel kind.', 'kind')
    const row = await prisma.marketingChannel.findFirst({ where: { kind: o.kind }, select: { status: true, credentialsEnc: true, lastError: true } })
    return NextResponse.json({ test: testConnection(o.kind, row, await getSettings(prisma)) })
  } catch (error) {
    return errorResponse(error, 'test connection')
  }
}
