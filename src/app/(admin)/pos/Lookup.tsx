'use client'

import Discount from './Discount'
import { useState } from 'react'
import { formatUsd } from '@/lib/day-records'

type Option = { id: number; sku: string; size: string | null; colour: string | null; quantity: number; sellingPriceUsd: string | null }
type Item = { variants: Option[]; id: number; productName: string; itemNumber: string; sellingPriceUsd: number; currentQuantity: number }

export default function Lookup({ staff }: { staff: boolean }) {
  const [item, setItem] = useState<Item | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function count(form: FormData, variant: Option) {
    if (!item || busy) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/stock-movements/adjust', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: item.id, variantId: variant.id, expectedQuantity: variant.quantity,
          newQuantity: Number(form.get('quantity')), countReason: form.get('reason') }),
      })
      if (!response.ok) {
        setMessage((await response.json()).error)
        return
      }
      const fresh = await fetch('/api/pos/products?item=' + encodeURIComponent(item.itemNumber), { cache: 'no-store' })
      if (!fresh.ok) throw new Error()
      setItem(await fresh.json())
      setMessage('Stock updated for ' + variant.sku)
    } catch {
      setItem(null)
      setMessage('Look up the item again to confirm the count.')
    } finally {
      setBusy(false)
    }
  }
  return <><form className="space-y-4" onSubmit={async event => {
    event.preventDefault()
    if (busy) return
    const code = String(new FormData(event.currentTarget).get('item')).trim()
    setBusy(true)
    setItem(null)
    setMessage('')
    try {
      const response = await fetch('/api/pos/products?item=' + encodeURIComponent(code), { cache: 'no-store' })
      if (response.ok) setItem(await response.json())
      else setMessage(response.status === 404 ? 'Item unavailable' : 'Unable to look up this item')
    } catch {
      setMessage('Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }}>
    <label className="block" htmlFor="item">Item number</label>
    <div className="flex gap-2">
      <input required maxLength={128} disabled={busy} id="item" name="item" autoComplete="off"
        onChange={() => { setItem(null); setMessage('') }} className="min-w-0 flex-1 rounded-lg border bg-white p-3" />
      <button className="min-h-11 rounded-lg bg-slate-900 px-4 text-white" disabled={busy}>{busy ? 'Looking up…' : 'Look up'}</button>
    </div>
    <div aria-live="polite">{message}
      {item && <div className="rounded-xl bg-white p-5 space-y-2">
        <p className="font-semibold">{item.productName} · {item.itemNumber}</p>
        <p>{formatUsd(item.sellingPriceUsd)} · {item.currentQuantity} in stock</p>
      </div>}
    </div>
  </form>
  {item?.variants.map(option => <section key={option.id + '-' + option.quantity} className="rounded-xl border bg-white p-4">
    <h2 className="font-semibold">{[option.colour, option.size, option.sku].filter(Boolean).join(' · ')}</h2>
    <p>{formatUsd(Number(option.sellingPriceUsd ?? item.sellingPriceUsd))} · {option.quantity} in stock</p>
    {!staff && <details>
      <summary className="cursor-pointer py-3">Adjust stock</summary>
      <form className="space-y-3" onSubmit={event => {
        event.preventDefault()
        count(new FormData(event.currentTarget), option)
      }}>
        <label className="block">New quantity on hand
          <input className="block w-full rounded border p-3" required type="number" min="0" step="1" name="quantity" />
        </label>
        <select className="w-full rounded border p-3" name="reason" aria-label="Count reason" required defaultValue="">
          <option value="">Choose a reason</option>
          <option value="STOCKTAKE">Stocktake</option><option value="DAMAGE">Damage</option>
          <option value="LOSS">Loss</option><option value="CORRECTION">Correction</option>
        </select>
        <button disabled={busy} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white">Save count</button>
      </form>
    </details>}
  </section>)}
  {staff && item && <Discount productId={item.id} />}
  </>
}
