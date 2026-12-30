// ZP-1676, ZP-992: the owner's bills from Vyra. OWNER only; 404 on a single-shop server or while Vyra makes no bills.
//   POST { action: 'price', want }              -> Price            nothing is written
//   POST { action: 'make', want, cents }        -> { number }       `cents`: the price that was on the screen
//   POST { action: 'cancel', number }           -> Billing
//   POST { action: 'said', number, reference }  -> Billing          "I have paid": switches on nothing
// The app never says that money arrived: only server/bills.ts does.
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { currentBusiness } from '@/lib/business-context'
import prisma from '@/lib/db'
import { billingSetup, cancelBill, makeBill, ownerBills, priceOf, readWant, sayPaid } from '@/lib/plans/bills'
import { badRequest, errorResponse, notFound, readJson } from '@/lib/website/http'

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const business = currentBusiness()
  if (!business || auth.session.role !== 'OWNER') return notFound('Bill')
  try {
    if (!billingSetup()) return notFound('Bill')
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>, who = auth.session.username, number = typeof body.number === 'string' ? body.number : ''
    const buyer = { id: business.id, name: business.brand.name, hosts: business.websites ?? {} }
    if (body.action === 'price' || body.action === 'make') {
      const want = readWant(body.want)
      if (want.kind === 'setup' || want.kind === 'credits') return badRequest('Please speak to Vyra.')
      if (body.action === 'price') return NextResponse.json(await priceOf(prisma, buyer, want))
      if (typeof body.cents !== 'number') return badRequest('Look at the price first.')
      return NextResponse.json({ number: await makeBill(prisma, buyer, want, who, body.cents) })
    }
    if (body.action === 'cancel') await cancelBill(prisma, number, who)
    else if (body.action === 'said') await sayPaid(prisma, number, body.reference, who)
    else return badRequest('Unknown action')
    return NextResponse.json(await ownerBills(prisma))
  } catch (error) {
    return errorResponse(error, 'work on the bill')
  }
}
