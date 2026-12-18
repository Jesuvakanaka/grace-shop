'use client'

import { useState } from 'react'

type Props = {
  id: string
  channel: 'BANK' | 'CARD_CLEARING'
  amount: number
  reference: string
  run: (save: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
}

export default function MerchantProof({ id, channel, amount, reference, run, refresh }: Props) {
  const [file, setFile] = useState<File>()
  const [result, setResult] = useState('')
  const bank = channel === 'BANK'
  const required = bank ? 'BANK_CREDITED' : 'TERMINAL_APPROVED'
  const accept = 'image/jpeg,image/png,image/webp'
  return <form className="space-y-3 text-sm" onSubmit={event => {
    event.preventDefault()
    if (!file || result !== required) return
    const data = new FormData(event.currentTarget)
    void run(async () => {
      const response = await fetch('/api/pos/splits/proof', {
        method: 'POST', body: file,
        headers: {
          'Content-Type': file.type, 'X-Split': id, 'X-Channel': channel,
          'X-Reference': reference, 'X-Amount': String(amount), 'X-Confirmation': result,
          'X-Merchant-Time': String(data.get('time')) + ':00+02:00', 'X-Redacted': 'yes',
        },
      })
      if (!response.ok) throw new Error((await response.json()).error)
      await refresh()
    })
  }}>
    <label className="block">{bank ? 'Merchant bank account' : 'Speed point result'}
      <select className="mt-1 w-full rounded border p-2" value={result} onChange={e => setResult(e.target.value)}>
        <option value="">Select result</option>
        <option value={required}>{bank ? 'Credit visible in merchant account' : 'Approved on terminal'}</option>
        <option value="unconfirmed">{bank ? 'Customer proof only' : 'Declined'}</option>
        <option value="unknown">Pending or unknown</option>
      </select>
    </label>
    {result && result !== required && <p role="alert">Leave this payment pending. Check with the owner before retrying.</p>}
    {result === required && <>
      <label className="block">Transaction time in Harare
        <input required name="time" type="datetime-local" className="block w-full rounded border p-2" />
      </label>
      <p>Cover card and account numbers, PINs, security codes and unrelated details before capture. Keep the amount, time and reference visible.</p>
      <label className="block">Photograph merchant {bank ? 'record' : 'slip'}
        <input className="block w-full" type="file" accept={accept} capture="environment"
          onChange={e => setFile(e.target.files?.[0])} />
      </label>
      <label className="block">Choose a saved image
        <input className="block w-full" type="file" accept={accept} onChange={e => setFile(e.target.files?.[0])} />
      </label>
      <p className="break-all">{file ? 'Selected · ' + file.name : 'JPEG, PNG or WebP up to 5 MiB'}</p>
      <label className="block"><input type="checkbox" required /> I checked the merchant amount and reference and removed sensitive details.</label>
      <button disabled={!file} className="min-h-11 rounded-lg border px-3 disabled:opacity-50">Save and confirm merchant record</button>
    </>}
  </form>
}
