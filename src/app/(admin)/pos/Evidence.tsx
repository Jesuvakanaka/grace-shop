'use client'

import { useState } from 'react'
import { formatUsd } from '@/lib/day-records'

type Payment = {
  id: number
  source: 'CARD_CLEARING' | 'BANK' | 'ECOCASH'
  amountCents: number
  state: string
  merchantTime?: string | null
  attachedAt?: string
  expired: boolean
}
const names = { CARD_CLEARING: 'Card terminal', BANK: 'Bank transfer', ECOCASH: 'EcoCash' }

function Upload({ id, onSaved }: { id: number; onSaved: () => void }) {
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="space-y-3" onSubmit={async event => {
    event.preventDefault()
    if (!file || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/pos/evidence/' + id, { method: 'POST', body: file })
      if (response.ok) onSaved()
      else setError((await response.json()).error || 'Unable to attach this image.')
    } catch {
      setError('No confirmation. Retry the same photo.')
    } finally {
      setBusy(false)
    }
  }}>
    <p className="text-sm">Use only the merchant receipt. Crop out personal details. Never photograph a card, PIN or security code.</p>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <label className="block">Take a photo
        <input className="block w-full py-2" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
          onChange={e => { setFile(e.target.files?.[0]); e.target.value = ''; setError('') }} />
      </label>
      <label className="block">Choose a saved receipt
        <input className="block w-full py-2" type="file" accept="image/jpeg,image/png,image/webp"
          onChange={e => { setFile(e.target.files?.[0]); e.target.value = ''; setError('') }} />
      </label>
      <p className="break-all text-sm">{file?.name ?? 'JPEG, PNG or WebP · up to 5 MB'}</p>
      <button disabled={!file} className="min-h-11 rounded-lg bg-slate-900 px-4 text-white disabled:opacity-50">
        {busy ? 'Saving…' : 'Save merchant copy'}
      </button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>
}

export default function Evidence({ owner }: { owner: boolean }) {
  const [payments, setPayments] = useState<Payment[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  return <details className="rounded-xl border bg-white p-4">
    <summary className="min-h-11 cursor-pointer py-2 font-semibold">Payment evidence</summary>
    <p className="text-sm">Attaching a merchant copy leaves the payment status unchanged.</p>
    <form className="my-3 flex gap-2" onSubmit={async event => {
      event.preventDefault()
      const sale = new FormData(event.currentTarget).get('sale')
      setPayments([])
      setBusy(true)
      setMessage('')
      try {
        const res = await fetch('/api/pos/evidence?sale=' + sale, { cache: 'no-store' })
        if (!res.ok) throw new Error()
        const rows: Payment[] = await res.json()
        setPayments(rows)
        if (!rows.length) setMessage('No matching card, bank or EcoCash payments.')
      } catch {
        setMessage('Unable to load payments. Check the sale number and try again.')
      } finally {
        setBusy(false)
      }
    }}>
      <input name="sale" aria-label="Sale number" placeholder="Sale number" type="number" min="1" required disabled={busy}
        className="min-w-0 flex-1 rounded-lg border p-3" onChange={() => { setPayments([]); setMessage('') }} />
      <button disabled={busy} className="min-h-11 rounded-lg border px-3">Find payment</button>
    </form>
    <p role="status">{message}</p>
    {payments.map(row => <article key={row.id} className="space-y-2 border-t py-4">
      <h3 className="font-medium">{names[row.source]} · {formatUsd(row.amountCents / 100)} · #{row.id}</h3>
      <p>{row.state}</p>
      {row.merchantTime && <p>Merchant time · {new Date(row.merchantTime).toLocaleString('en-GB', { timeZone: 'Africa/Harare' })} CAT</p>}
      {row.expired ? <p>Copy expired</p> : row.attachedAt ?
        (owner ? <a target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline"
          href={'/api/pos/evidence/' + row.id}>View merchant copy</a> : <p role="status">Merchant copy saved</p>) :
        row.state !== 'FAILED' && <Upload id={row.id} onSaved={() => setPayments(current => current.map(p =>
          p.id === row.id ? { ...p, attachedAt: new Date().toISOString() } : p))} />}
    </article>)}
  </details>
}
