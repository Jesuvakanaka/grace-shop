// ZP-1120 (MM-15-AC5): erase one person's personal details. OWNER only, repeat-safe; sales and records are kept.
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { takeReason } from '@/lib/marketing/audit'
import { marketingAuth } from '@/lib/marketing/guard'
import { eraseContact } from '@/lib/marketing/privacy'
import { asObject, onlyKeys } from '@/lib/marketing/validate'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  const auth = await marketingAuth(request)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid contact id')
  try {
    const o = asObject(await readJson(request))
    const reason = takeReason(o)
    onlyKeys(o, ['confirm'])
    // The screen asks first; a bare call without the confirmation is refused, so nothing is erased by accident.
    if (o.confirm !== true) return badRequest('Confirm that you want to erase this person.')
    return NextResponse.json(await eraseContact(prisma, id, auth.session.username, reason))
  } catch (error) {
    return errorResponse(error, 'erase contact')
  }
}
