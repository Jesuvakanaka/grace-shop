'use client'

import Discount from './Discount'
import { useState } from 'react'
import { formatUsd } from '@/lib/day-records'

type Item = { id: number; productName: string; itemNumber: string; sellingPriceUsd: number; currentQuantity: number }

export default function Lookup({ staff }: { staff: boolean }) {
  const [item, setItem] = useState<Item | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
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
  {staff && item && <Discount productId={item.id} />}
  </>
}
