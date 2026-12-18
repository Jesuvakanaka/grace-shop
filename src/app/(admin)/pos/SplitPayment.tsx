'use client'

import MerchantProof from './MerchantProof'
import Tender, { receivedCents } from './Tender'
import { useState } from 'react'
import { total, type Draft, type BasketLine } from '@/lib/pos/basket'
import { formatUsd } from '@/lib/day-records'
import type { DebtorAccount } from '@/lib/report-records'

const names = { CASH: 'Cash', ECOCASH: 'EcoCash', BANK: 'Bank transfer', CARD_CLEARING: 'Card terminal', CREDIT: 'Credit' }
type Channel = keyof typeof names
const channels = Object.keys(names) as Channel[]
type Part = { channel: Channel; amountCents: number; providerReference: string | null; verifiedAt: string | null }
type Attempt = { proofs?: { source: string; expiresAt: string }[]; tenderCents: number | null; id: string; lines: BasketLine[]; saleId: number | null; parts: Part[]; debtorId: number | null; createdAt: string }
const button = 'min-h-11 rounded-lg border px-3 text-sm'
const primary = 'w-full min-h-12 rounded-lg bg-emerald-900 text-white disabled:opacity-50'
const usd = (cents: number) => formatUsd(cents / 100)

async function request(path: string, body?: object) {
  const response = await fetch('/api/pos/' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Check payment lookup.')
  return data
}

export default function SplitPayment({ draft, leave, back }: {
  draft: Draft | null; leave: (message: string, saleId?: number) => void; back: () => void
}) {
  const [cash, setCash] = useState('')
  const [amounts, setAmounts] = useState<Partial<Record<Channel, string>>>({})
  const [customers, setCustomers] = useState<DebtorAccount[]>([])
  const [row, setRow] = useState<Attempt | null>(null)
  const [list, setList] = useState<Attempt[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const amount = (c: Channel) => Math.round(Number(amounts[c] || 0) * 100)
  const tender = amount('CASH') > 0 ? receivedCents(cash) : 0
  const remaining = (draft ? total(draft.lines) : 0) - channels.reduce((sum, c) => sum + amount(c), 0)

  function confirmed(part: Part) {
    if (!part.verifiedAt) return false
    if (row?.saleId || (part.channel !== 'BANK' && part.channel !== 'CARD_CLEARING')) return true
    return row?.proofs?.some(p => p.source === part.channel && Date.parse(p.expiresAt) > Date.now())
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setNotice('')
    try {
      await action()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Check payment lookup before retrying.')
    } finally {
      setBusy(false)
    }
  }

  function lookup() {
    return run(async () => {
      if (draft) setRow(await request('splits?id=' + draft.id))
      else {
        setRow(null)
        setList(await request('splits'))
      }
    })
  }

  return <fieldset disabled={busy} className="min-w-0 space-y-4 rounded-xl border bg-white p-4">
    <h2 className="font-semibold">{row || !draft ? 'Payment lookup' : 'Split payment · ' + usd(total(draft.lines))}</h2>
    {notice && <p role="alert" className="text-rose-800">{notice}</p>}
    {!row && draft && <form className="space-y-3" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const parts = channels.filter(c => amount(c) > 0).map(channel => ({
        channel, amountCents: amount(channel), reference: data.get(channel + '-ref') ?? undefined,
      }))
      void run(async () => {
        setUncertain(true)
        setRow(await request('baskets', { ...draft, action: 'stage', parts, tenderCents: tender, debtorId: Number(data.get('debtor')) }))
      })
    }}>
      {channels.map(c => <div key={c}>
        <label className="flex items-center justify-between">{names[c]}
          <input className="w-32 rounded border p-2 text-right" type="number" min="0" step="0.01" inputMode="decimal"
            placeholder="0.00" value={amounts[c] ?? ''} onChange={e => {
              const value = e.target.value
              setAmounts({ ...amounts, [c]: value })
              if (c === 'CREDIT' && Number(value) > 0 && !customers.length) void run(async () => {
                const res = await fetch('/api/debtors', { cache: 'no-store' })
                if (!res.ok) throw new Error('Unable to load customers.')
                setCustomers(await res.json())
              })
            }} />
        </label>
        {amount(c) > 0 && c !== 'CASH' && c !== 'CREDIT' &&
          <input required maxLength={128} name={c + '-ref'} className="mt-2 w-full rounded border p-2"
            aria-label={names[c] + ' reference'} placeholder={names[c] + ' reference'} />}
        {c === 'CREDIT' && amount(c) > 0 && <select required name="debtor" aria-label="Credit customer" className="mt-2 w-full rounded border p-2">
          <option value="">Select credit customer</option>
          {customers.map(d => <option key={d.id} value={d.id}>#{d.id} · {d.customerName} · {d.phoneNumber}</option>)}
        </select>}
      </div>)}
      {amount('CASH') > 0 && <Tender due={amount('CASH')} value={cash} change={setCash} />}
      <p aria-live="polite">{remaining < 0 ? 'Over by ' : 'Remaining '}{usd(Math.abs(remaining))}</p>
      <p className="text-sm">Use terminal or bank transaction IDs only. Never enter card numbers or PINs. Check amounts and references before saving. Saved details are locked for verification.</p>
      <button className={primary} disabled={remaining !== 0 || tender < amount('CASH') || tender > 2147483647}>Save for verification</button>
    </form>}
    {!row && !draft && list.map(r => <button key={r.id} className={button + ' w-full text-left'} onClick={() => setRow(r)}>
      {r.saleId ? 'Receipt #' + r.saleId : 'Pending'} · {usd(total(r.lines))} · {r.lines[0].sku} · {new Date(r.createdAt).toLocaleString()}
    </button>)}
    {row && <>
      <p>{row.lines.map(l => l.units + ' × ' + l.sku).join(', ')} · {usd(total(row.lines))}</p>
      {!row.saleId && <p className="text-sm">Check each electronic payment in the merchant account or terminal. Leave uncertain amounts pending. Do not charge again.</p>}
      {row.parts.map(p => <div className="space-y-2 border-t pt-2" key={p.channel}>
        <p className="break-words">{names[p.channel]} · {usd(p.amountCents)} {p.providerReference || (p.channel === 'CREDIT' ? '· Customer #' + row.debtorId : '')}</p>
        {p.channel === 'CASH' && row.tenderCents != null && <p>Received {usd(row.tenderCents)} · Change {usd(row.tenderCents - p.amountCents)}</p>}
        {confirmed(p) ? <span className="text-emerald-800">Confirmed</span> :
          p.channel === 'BANK' || p.channel === 'CARD_CLEARING' ?
          <MerchantProof id={row.id} channel={p.channel} amount={p.amountCents} reference={p.providerReference!}
            run={run} refresh={async () => setRow(await request('splits?id=' + row.id))} /> :
          <button className={button} onClick={() => run(async () => {
            setRow(await request('splits', { action: 'verify', id: row.id, channel: p.channel, amountCents: p.amountCents, reference: p.providerReference }))
          })}>{p.channel === 'CREDIT' ? 'Confirm agreed credit' : 'Confirm ' + names[p.channel] + ' received'}</button>}
      </div>)}
      {row.saleId ? <p>Receipt #{row.saleId} · Sale completed</p> :
        <button className={primary} disabled={row.parts.some(p => !confirmed(p))} onClick={() => run(async () => {
          const result = await request('splits', { action: 'complete', id: row.id })
          leave('Receipt #' + result.saleId + ' · Sale completed', result.saleId)
        })}>Complete sale</button>}
    </>}
    {(!draft || uncertain) && <button className={button} onClick={lookup}>{draft ? 'Check saved payment' : 'Load pending and recent payments'}</button>}
    {row ? <button className={button} onClick={() => leave(row.saleId ? 'Sale completed' : 'Saved in payment lookup. Stock is not reserved.')}>Back to register</button>
      : <button className={button} onClick={back}>Back</button>}
  </fieldset>
}
