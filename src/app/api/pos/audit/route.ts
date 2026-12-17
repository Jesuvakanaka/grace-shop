import { Prisma } from '@prisma/client'
import db from '@/lib/db'
import { authorizePos } from '@/lib/pos/access'
import { identity } from '@/lib/pos/audit'
import { reasons, declineReasons } from '@/lib/pos/reasons'

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'report')
  if (!auth.ok) return auth.response
  const cursor = Number(new URL(request.url).searchParams.get('before') ?? 2147483648)
  if (!Number.isInteger(cursor) || cursor < 1 || cursor > 2147483648) return reply({ error: 'Invalid cursor' }, 400)
  const events = await db.posAuditEvent.findMany({
    where: { shopKey: auth.session.shop, ...(cursor <= 2147483647 && { id: { lt: cursor } }) },
    include: { decision: { select: { id: true } } }, orderBy: { id: 'desc' }, take: 50,
  })
  return reply(events)
}

export async function POST(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  const actor = identity(auth.session)
  const body = await request.json().catch(() => null)
  const invalid = () => reply({ error: 'Choose a reason and check the request details.' }, 400)
  if (!body || typeof body !== 'object') return invalid()
  const { action, reason, productId, cents, requestId } = body
  if (action === 'DISCOUNT_REQUESTED') {
    if (actor.role !== 'STAFF') return reply({ error: 'Staff requests only' }, 403)
    if (!reasons.includes(reason) || !Number.isInteger(productId) || productId < 1 || productId > 2147483647 ||
        !Number.isSafeInteger(cents) || cents < 1) return invalid()
    const product = await db.product.findUnique({ where: { id: productId }, select: {
      sellingPriceUsd: true, variants: { select: { id: true, sellingPriceUsd: true, isDefault: true, labelRetiredAt: true } },
    } })
    if (!product) return reply({ error: 'Item unavailable' }, 404)
    const variant = product.variants.find(v => v.id === body.variantId || (body.variantId == null && v.isDefault))
    if (!variant || variant.labelRetiredAt || (variant.isDefault && product.variants.length > 1)) return invalid()
    const original = Math.round((variant.sellingPriceUsd?.toNumber() ?? product.sellingPriceUsd) * 100)
    if (!Number.isSafeInteger(original) || cents >= original) return invalid()
    const event = await db.posAuditEvent.create({ data: {
      ...actor, action, reason, reference: 'Product #' + productId,
      before: { productId, variantId: variant.id, cents: original }, after: { cents },
    } })
    return reply({ id: event.id }, 201)
  }

  if (actor.role !== 'OWNER') return reply({ error: 'Owner approval required' }, 403)
  if (!['DISCOUNT_APPROVED', 'DISCOUNT_DECLINED'].includes(action) ||
      !(action === 'DISCOUNT_APPROVED' ? reasons.includes(reason) : declineReasons.includes(reason)) ||
      !Number.isInteger(requestId) || requestId < 1 || requestId > 2147483647) return invalid()
  try {
    return await db.$transaction(async tx => {
      const source = await tx.posAuditEvent.findFirst({
        where: { id: requestId, shopKey: actor.shopKey, action: 'DISCOUNT_REQUESTED' },
      })
      if (!source) return reply({ error: 'Unknown request' }, 404)
      if (source.actorId === actor.actorId) return reply({ error: 'Another owner must review this request' }, 403)
      const before = source.before as { productId: number; variantId?: number; cents: number }
      if (action === 'DISCOUNT_APPROVED') {
        const [item] = await tx.$queryRaw<{ sellingPriceUsd: number }[]>`SELECT "sellingPriceUsd" FROM "Product" WHERE id = ${before.productId} FOR UPDATE`
        const option = await tx.productVariant.findFirst({
          where: { productId: before.productId, labelRetiredAt: null,
            ...(before.variantId ? { id: before.variantId } : { isDefault: true }) },
        })
        if (!item || !option || Math.round((option.sellingPriceUsd?.toNumber() ?? item.sellingPriceUsd) * 100) !== before.cents) {
          return reply({ error: 'Item changed. Decline and request a fresh price.' }, 409)
        }
      }
      const event = await tx.posAuditEvent.create({ data: {
        ...actor, action, reason, requestId, reference: source.reference,
        before, after: source.after as Prisma.InputJsonObject,
      } })
      return reply({ id: event.id }, 201)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return reply({ error: 'Already reviewed. Refresh the log.' }, 409)
    }
    throw error
  }
}
