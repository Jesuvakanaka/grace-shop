import { stageSplit } from '@/lib/pos/splits'
import db from '@/lib/db'
import { authorizePos, posSalesEnabled } from '@/lib/pos/access'
import { type BasketLine, saleLines, total } from '@/lib/pos/basket'
import { findLabel } from '@/lib/pos/labels'
import { checkPostingDay, snapshotLine } from '@/lib/pos/checkout'
import { resolveVariant } from '@/lib/products/variant-stock'
import { lockLedger, requireOpenDay } from '@/lib/ledger-write'
import { WebsiteError } from '@/lib/website/http'
import { currentShopKey } from '@/lib/shop-key'

const select = { id: true, revision: true, lines: true } as const
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  if (!posSalesEnabled()) return new Response(null, { status: 404 })
  return reply(await db.posBasket.findMany({
    where: { shopKey: currentShopKey(), operatorId: auth.session.userId }, select, orderBy: { updatedAt: 'desc' },
  }))
}

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 2147483647
}

export async function POST(request: Request) {
  const auth = await authorizePos(request, 'register')
  if (!auth.ok) return auth.response
  if (!posSalesEnabled()) return new Response(null, { status: 404 })
  const body = await request.json().catch(() => null)
  const { action, id, revision, lines } = body ?? {}
  if (!['hold', 'review', 'discard', 'stage'].includes(action) || typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id) || (revision !== 0 && !positive(revision))) {
    return reply({ error: 'Invalid basket' }, 400)
  }
  const shopKey = currentShopKey()
  const operatorId = auth.session.userId
  try {
    return await db.$transaction(async tx => {
      await lockLedger(tx)
      const where = { id, revision, shopKey, operatorId }
      const stale = () => reply({ error: 'Basket changed or already sold. Refresh held sales.' }, 409)
      if (await tx.posReceipt.findFirst({ where: { shopKey, requestKey: id } })) return stale()
      if (await tx.posSplit.findFirst({ where: { id } })) return reply({ error: 'Payment already saved. Open payment lookup.' }, 409)
      if (revision && !await tx.posBasket.findFirst({ where })) return stale()
      if (!revision && await tx.posBasket.findFirst({ where: { id } })) return stale()
      if (action === 'discard') {
        if (!revision) return stale()
        await tx.posBasket.deleteMany({ where })
        return reply({ discarded: true })
      }
      if (!Array.isArray(lines) || !lines.length || lines.length > 100) return reply({ error: 'Invalid items' }, 400)
      const refreshed: BasketLine[] = []
      const seen = new Set<number>()
      for (const line of lines) {
        if (!positive(line?.id) || seen.has(line.id) || !positive(line.units)) return reply({ error: 'Check quantities' }, 400)
        seen.add(line.id)
        const label = await findLabel({ id: line.id }, tx)
        if (!label) return reply({ error: 'Item unavailable. Remove the retired item.' }, 409)
        const next: BasketLine = { ...label, units: line.units }
        if (line.discountRequestId != null) {
          if (!positive(line.discountRequestId) || !positive(line.approvedCents) || line.units !== 1) {
            return reply({ error: 'Check the discount details.' }, 400)
          }
          next.discountRequestId = line.discountRequestId
          next.approvedCents = line.approvedCents
        }
        refreshed.push(next)
      }
      if (action === 'review' || action === 'stage') {
        const changed = refreshed.some((l, i) => l.sellingPriceUsd !== lines[i].sellingPriceUsd)
        const short = refreshed.find(l => l.quantity < l.units)
        if (short || changed) return reply({ lines: refreshed, error: short ?
          'Only ' + short.quantity + ' available for ' + short.sku : 'Prices changed. Check the updated total and review again.' }, 409)
        for (const line of saleLines(refreshed)) {
          const selection = await resolveVariant(tx, line.productId, line.variantId)
          await snapshotLine(tx, auth.session, line, selection)
        }
        const now = new Date()
        await requireOpenDay(tx, now)
        await checkPostingDay(tx, now, shopKey)
        if (total(refreshed) > 2147483647) return reply({ error: 'Sale exceeds supported total.' }, 400)
        if (action === 'stage') return reply(await stageSplit(tx, where, refreshed, body.parts, body.debtorId, body.tenderCents))
        return reply({ lines: refreshed, cents: total(refreshed) })
      }
      const saved = revision
        ? await tx.posBasket.update({ where, data: { lines: refreshed, revision: { increment: 1 } }, select })
        : await tx.posBasket.create({ data: { id, shopKey, operatorId, lines: refreshed }, select })
      return reply(saved)
    }, { timeout: 15000 })
  } catch (error) {
    if (error instanceof WebsiteError) return reply({ error: error.message }, error.status)
    throw error
  }
}
