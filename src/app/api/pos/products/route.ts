import { NextResponse } from 'next/server'
import db from '@/lib/db'
import { authorizePos } from '@/lib/pos/access'
import { sellingFields } from '@/lib/pos/products'

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'lookup')
  if (!auth.ok) return auth.response
  const itemNumber = new URL(request.url).searchParams.get('item')?.trim()
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!itemNumber || itemNumber.length > 128) {
    return NextResponse.json({ error: 'Enter an item number' }, { status: 400, headers })
  }
  const product = await db.product.findUnique({ where: { itemNumber }, select: {
    ...sellingFields, variants: { where: { isDefault: false }, orderBy: { sku: 'asc' },
      select: { id: true, sku: true, colour: true, size: true, quantity: true, sellingPriceUsd: true } },
  } })
  return product ? NextResponse.json(product, { headers })
    : NextResponse.json({ error: 'Item not found' }, { status: 404, headers })
}
