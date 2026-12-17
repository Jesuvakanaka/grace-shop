'use client'

import { useRef, useState } from 'react'
import { formatUsd } from '@/lib/day-records'

type Props = {
  label: { id: number; productId: number; sellingPriceUsd: number }
  staff: boolean
  busy: boolean
  setBusy: (value: boolean) => void
  complete: (receipt: string) => void
}

export default function CashSale({ label, staff, busy, setBusy, complete }: Props) {
  const retry = useRef<{ key: string; payload: string } | null>(null)
  const [discount, setDiscount] = useState(false)
  const [message, setMessage] = useState('')
  const [price, setPrice] = useState('')
  const due = discount ? Number(price) : label.sellingPriceUsd

  return <form className="space-y-3" onSubmit={async e => {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    const line = { productId: label.productId, variantId: label.id, quantity: 1, unitPrice: due,
      ...(discount && { discountRequestId: Number(form.get('requestId')) }) }
    const payload = JSON.stringify(line)
    if (retry.current?.payload !== payload) retry.current = { key: crypto.randomUUID(), payload }
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestKey: retry.current.key, register: true, items: [line], paymentType: 'CASH', cashAmount: due }) })
      const sale = await response.json()
      if (!response.ok) return setMessage(sale.error || 'Unable to confirm sale.')
      complete('Receipt #' + sale.id + ' · ' + formatUsd(sale.totalAmount) + ' cash received')
    } catch {
      setMessage('No confirmation. Retry this same sale to check its receipt.')
    } finally {
      setBusy(false)
    }
  }}>
    <fieldset disabled={busy} className="space-y-3">
      {staff && <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={discount} onChange={event => setDiscount(event.target.checked)} />
        Use an approved discount
      </label>}
      {discount && <>
        <label className="block">Request number
          <input required name="requestId" type="number" min="1" className="block w-full rounded border p-3" />
        </label>
        <label className="block">Approved USD price
          <input required type="number" step="0.01" min="0.01" max={label.sellingPriceUsd} value={price}
            onChange={event => setPrice(event.target.value)} className="block w-full rounded border p-3" />
        </label>
      </>}
      <button className="min-h-12 w-full rounded-lg bg-emerald-900 px-3 text-white" disabled={!(due > 0)}>
        {busy ? 'Recording…' : 'Confirm cash received · ' + formatUsd(due)}
      </button>
    </fieldset>
    <p role="status">{message}</p>
  </form>
}
