import Link from 'next/link'
import db from '@/lib/db'
import { formatUsd } from '@/lib/day-records'
import { requirePageAccess } from '@/lib/pos/pages'
import { currentShopKey } from '@/lib/shop-key'
import Print from './Print'

const names = { CASH: 'Cash', BANK: 'Bank transfer', ECOCASH: 'EcoCash', CARD_CLEARING: 'Card', CREDIT: 'Credit owed' }
const usd = (cents: number) => formatUsd(cents / 100)
const time = (date: Date) => date.toLocaleString('en-GB', { timeZone: 'Africa/Harare', dateStyle: 'medium', timeStyle: 'short' })

export default async function Receipts({ searchParams }: { searchParams: Promise<{ number?: string }> }) {
  const actor = await requirePageAccess('register')
  const shopKey = currentShopKey()
  const scope = { shopKey, ...(actor.role === 'STAFF' && { operatorId: actor.userId }) }
  const { number } = await searchParams
  const saleId = Number(number)
  const receipt = number && /^\d{1,10}$/.test(number) && saleId <= 2147483647
    ? await db.posReceipt.findFirst({ where: { ...scope, saleId },
      select: { tenderCents: true, sale: { select: {
        saleDate: true, createdBy: true, totalAmount: true, cashAmount: true, status: true,
        items: { orderBy: { id: 'asc' }, select: { id: true, quantity: true,
          snapshot: { select: { productName: true, sku: true, colour: true, size: true, paidPriceCents: true } } } },
        payments: { where: { shopKey, state: 'CONFIRMED' }, orderBy: { id: 'asc' },
          select: { id: true, amountCents: true, account: { select: { channel: true } } } },
      } } },
    }) : null
  const recent = receipt ? [] : await db.posReceipt.findMany({ where: scope, take: 15, orderBy: { saleId: 'desc' },
    select: { saleId: true, sale: { select: { saleDate: true, totalAmount: true } } } })
  const sale = receipt?.sale
  return <main className="mx-auto max-w-md space-y-5 bg-white p-5 text-slate-950 print:p-0">
    <nav className="flex justify-between print:hidden">
      <Link href="/pos" className="underline">Back to register</Link>
      <Link href="/receipts" className="underline">Recent receipts</Link>
    </nav>
    <form action="/receipts" className="flex gap-2 print:hidden">
      <input name="number" inputMode="numeric" pattern="[0-9]+" required aria-label="Receipt number" placeholder="Receipt number"
        className="min-w-0 flex-1 rounded-lg border p-3" />
      <button className="rounded-lg border px-3">Find receipt</button>
    </form>
    {number && !receipt && <p role="alert">Receipt unavailable. Check the number or ask the owner.</p>}
    {receipt && sale ? <>
      <article className="space-y-4 text-sm tabular-nums">
        <header className="text-center">
          <h1 className="text-xl font-semibold">{shopKey === 'vyra' ? 'Vyara' : shopKey}</h1>
          <p>Sales receipt #{saleId} · USD</p>
          <p>{time(sale.saleDate)} CAT</p>
          <p>Attendant · {sale.createdBy}</p>
          {sale.status !== 'COMPLETED' && <strong>{sale.status}</strong>}
        </header>
        {sale.items.map(({ id, quantity, snapshot: item }) => item && <section key={id} className="break-inside-avoid border-t pt-2">
          <strong className="break-words">{item.productName || item.sku}</strong>
          <p>{[item.productName && item.sku, item.colour, item.size].filter(Boolean).join(' · ')}</p>
          <p className="flex justify-between">{quantity} × {usd(item.paidPriceCents)}<span>{usd(quantity * item.paidPriceCents)}</span></p>
        </section>)}
        <div className="break-inside-avoid space-y-1 border-t pt-3">
          <p className="flex justify-between text-lg font-semibold">Total due <span>{formatUsd(sale.totalAmount)}</span></p>
          {sale.payments.map(p => <p key={p.id} className="flex justify-between">{names[p.account.channel]}<span>{usd(p.amountCents)}</span></p>)}
          {sale.cashAmount > 0 && (receipt.tenderCents === null ? <p>Cash received and change were not recorded.</p> : <>
            <p className="flex justify-between">Cash received <span>{usd(receipt.tenderCents)}</span></p>
            <p className="flex justify-between font-semibold">Change <span>{usd(receipt.tenderCents - Math.round(sale.cashAmount * 100))}</span></p>
          </>)}
        </div>
      </article>
      <Print />
    </> : <section>
      <h1 className="mb-2 font-semibold">Recent receipts</h1>
      {!recent.length && <p>No receipts yet.</p>}
      {recent.map(r => <Link key={r.saleId} href={'/receipts?number=' + r.saleId} className="flex justify-between border-t py-4">
        #{r.saleId} · {time(r.sale.saleDate)} <strong>{formatUsd(r.sale.totalAmount)}</strong>
      </Link>)}
    </section>}
  </main>
}
