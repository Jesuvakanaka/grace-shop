'use client'

import { useState } from 'react'
import { reasons } from '@/lib/pos/reasons'

export default function Discount({ productId, variantId }: { productId: number; variantId?: number }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className="space-y-3 rounded-xl border p-4" onSubmit={async e => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    try {
      const response = await fetch('/api/pos/audit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DISCOUNT_REQUESTED', productId, variantId,
          cents: Math.round(Number(form.get('price')) * 100), reason: form.get('reason') }),
      })
      const result = await response.json()
      setMessage(response.ok ? 'Request #' + result.id + ' sent. Confirm with the owner before selling.' : result.error)
    } catch {
      setMessage('Unable to confirm. Check with the owner before retrying.')
    } finally {
      setBusy(false)
    }
  }}>
    <label className="block">Proposed unit price (USD)
      <input className="block w-full rounded border p-3" type="number" name="price" required min="0.01" step="0.01" />
    </label>
    <select className="w-full rounded border p-3" name="reason" aria-label="Reason" required defaultValue="">
      <option value="">Choose a reason</option>{reasons.map(r => <option key={r}>{r}</option>)}
    </select>
    <button disabled={busy} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white">Request discount</button>
    <p role="status">{message}</p>
  </form>
}
