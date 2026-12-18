'use client'

import { useState } from 'react'
import { price, saleLines, total, type BasketLine, type Draft } from '@/lib/pos/basket'
import { formatUsd } from '@/lib/day-records'
import type { DebtorAccount } from '@/lib/report-records'
import Link from 'next/link'
import Tender, { receivedCents } from './Tender'
import SplitPayment from './SplitPayment'
import Discount from './Discount'

type Props = {
  staff: boolean
  busy: boolean
  setBusy: (value: boolean) => void
  draft: Draft | null
  setDraft: (draft: Draft | null) => void
  setLocked: (value: boolean) => void
  notify: (message: string) => void
}

const secondary = 'min-h-11 rounded-lg border px-3 text-sm font-medium'
const primary = 'min-h-12 w-full rounded-lg bg-emerald-900 px-3 font-semibold text-white disabled:opacity-50'

export default function CashSale({ staff, busy, setBusy, draft, setDraft, setLocked, notify }: Props) {
  const [cash, setCash] = useState('')
  const [lastReceipt, setLastReceipt] = useState<number>()
  const [split, setSplit] = useState(false)
  const [customers, setCustomers] = useState<DebtorAccount[] | null>(null)
  const [debtorId, setDebtorId] = useState('')
  const [held, setHeld] = useState<Draft[] | null>(null)
  const [stage, setStage] = useState<'edit' | 'review' | 'retry'>('edit')
  const [notice, setNotice] = useState('')
  const lines = draft?.lines ?? []
  const amount = total(lines)
  const tender = receivedCents(cash)
  const incomplete = customers ? !debtorId : tender < amount || tender > 2147483647
  const units = lines.reduce((n, line) => n + line.units, 0)

  function edit(next: Draft | null) {
    setCash('')
    setCustomers(null)
    setDebtorId('')
    setStage('edit')
    setLocked(false)
    setDraft(next)
    setNotice('')
    notify('')
    setHeld(null)
  }

  function change(line: BasketLine, patch: Partial<BasketLine>) {
    if (!draft) return
    const updated = lines.map(l => l === line ? { ...l, ...patch } : l).filter(l => l.units > 0)
    edit(updated.length || draft.revision ? { ...draft, lines: updated } : null)
  }

  async function basket(action: 'list' | 'hold' | 'review' | 'discard') {
    setBusy(true)
    setNotice('')
    notify('')
    try {
      const response = await fetch('/api/pos/baskets', action === 'list' ? { cache: 'no-store' } : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, action }),
      })
      const result = await response.json()
      if (!response.ok) {
        if (draft && result.lines) setDraft({ ...draft, lines: result.lines })
        setNotice(result.error || 'Refresh the register and try again.')
        return
      }
      if (action === 'list') setHeld(result)
      else if (action === 'review' && draft) {
        setDraft({ ...draft, lines: result.lines })
        setStage('review')
        setLocked(true)
      } else {
        edit(null)
        notify(action === 'hold' ? 'Sale held. Stock stays available.' : 'Held sale discarded.')
      }
    } catch {
      setNotice('Could not verify the basket. Check the connection and held sales.')
    } finally {
      setBusy(false)
    }
  }

  async function chooseCredit() {
    setBusy(true)
    setNotice('')
    try {
      const response = await fetch('/api/debtors', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setCustomers(await response.json())
    } catch {
      setNotice('Could not load customer accounts.')
    } finally {
      setBusy(false)
    }
  }

  async function pay() {
    if (!draft || busy || incomplete) return
    setBusy(true)
    try {
      const response = await fetch('/api/sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestKey: draft.id, basketRevision: draft.revision || undefined,
          register: true, items: saleLines(lines), ...(customers
            ? { paymentType: 'CREDIT', creditAmount: amount / 100, debtorId: Number(debtorId) }
            : { paymentType: 'CASH', cashAmount: amount / 100, tenderCents: tender }) }),
      })
      const result = await response.json()
      if (response.status >= 500) throw new Error()
      if (!response.ok) {
        edit(draft)
        setNotice(result.error || 'Check this sale before taking payment.')
        return
      }
      edit(null)
      setLastReceipt(result.id)
      notify('Receipt #' + result.id + ' · ' + formatUsd(result.totalAmount) + (customers ? ' on credit · #' + debtorId : ' · Change ' + formatUsd((tender - amount) / 100)))
    } catch {
      setStage('retry')
      setNotice('No confirmation. Retry this receipt without recording another sale.')
    } finally {
      setBusy(false)
    }
  }

  if (split) return <SplitPayment draft={draft} back={() => { setSplit(false); setLocked(!!draft) }}
    leave={(message, saleId) => { setLastReceipt(saleId); setSplit(false); edit(null); notify(message) }} />

  return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <header className="flex items-center justify-between gap-2">
      <h2 className="font-semibold">{stage === 'edit' ? 'Current sale' : 'Review sale'} · {units}</h2>
      {!draft && <button className={secondary} onClick={() => basket('list')}>Held sales</button>}
      {draft && stage === 'edit' && lines.length > 0 &&
        <button className={secondary} onClick={() => basket('hold')}>Hold sale</button>}
    </header>
    {!draft && lastReceipt && <Link className="block min-h-11 underline" href={'/receipts?number=' + lastReceipt}>View or print receipt #{lastReceipt}</Link>}
    {!draft && <button className={secondary} onClick={() => { setLocked(true); setSplit(true) }}>Payment lookup</button>}
    {!draft && !held && <p className="text-sm text-slate-600">Scan a label or enter a SKU to start.</p>}
    {!draft && held?.length === 0 && <p>No held sales.</p>}
    {!draft && held?.map((d, i) => <button key={d.id} className={secondary + ' block w-full text-left'}
      onClick={() => edit(d)}>Resume {i + 1} · {d.lines[0].sku} · {formatUsd(total(d.lines) / 100)}</button>)}
    {lines.map(l => <section key={l.id} className="space-y-2 border-t py-3">
      <div className="flex justify-between gap-2">
        <div className="min-w-0 break-words">
          <h3 className="font-medium">{l.productName}</h3>
          <p className="text-sm text-slate-600">{[l.colour, l.size, l.sku].filter(Boolean).join(' · ')}</p>
          <p className="text-sm">{l.units} × {formatUsd(price(l) / 100)}</p>
        </div>
        <strong>{formatUsd(price(l) * l.units / 100)}</strong>
      </div>
      {stage === 'edit' && <>
        <div className="flex items-center gap-2">
          <button className={secondary} aria-label={'Decrease ' + l.sku} disabled={l.units === 1}
            onClick={() => change(l, { units: l.units - 1 })}>−</button>
          <span className="min-w-6 text-center">{l.units}</span>
          <button className={secondary} aria-label={'Increase ' + l.sku} disabled={!!l.discountRequestId || l.units >= l.quantity}
            onClick={() => change(l, { units: l.units + 1 })}>+</button>
          <button className="ml-auto min-h-11 text-sm text-rose-800" onClick={() => change(l, { units: 0 })}>Remove</button>
        </div>
        {staff && l.units === 1 && (l.discountRequestId ?
          <button className={secondary} onClick={() => change(l, { discountRequestId: undefined, approvedCents: undefined })}>
            Remove discount #{l.discountRequestId}</button> :
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-sm">Discount</summary>
            <Discount productId={l.productId} variantId={l.id} />
            <form className="mt-2 space-y-2" onSubmit={event => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              change(l, { discountRequestId: Number(data.get('request')), approvedCents: Math.round(Number(data.get('price')) * 100) })
            }}>
              <input name="request" type="number" required min="1" placeholder="Request number" aria-label="Request number" className="w-full rounded border p-3" />
              <input name="price" type="number" required min="0.01" step="0.01" max={l.sellingPriceUsd}
                placeholder="Approved USD price" aria-label="Approved USD price" className="w-full rounded border p-3" />
              <button className={secondary}>Apply discount for review</button>
            </form>
          </details>)}
      </>}
    </section>)}
    {notice && <p role="alert" className="text-sm text-rose-800">{notice}</p>}
    {draft && lines.length > 0 && <>
      <p className="flex justify-between border-t pt-3 text-lg font-semibold">Total <span>{formatUsd(amount / 100)}</span></p>
      {stage === 'review' && !customers && <Tender due={amount} value={cash} change={setCash} />}
      {stage === 'review' && !customers && <button className={secondary} onClick={() => setSplit(true)}>Split payment</button>}
      {stage === 'review' && (customers ? <>
        <label className="block">Customer account
          <select className="w-full rounded border p-3" value={debtorId} onChange={event => setDebtorId(event.target.value)}>
            <option value="">Select a customer</option>
            {customers.map(c => <option key={c.id} value={c.id}>#{c.id} · {c.customerName} · {c.phoneNumber || 'No phone'}</option>)}
          </select>
        </label>
        <button className={secondary} onClick={() => { setCustomers(null); setDebtorId('') }}>Switch to cash</button>
      </> : <button className={secondary} onClick={chooseCredit}>Sell on credit</button>)}
      {stage === 'edit' ? <button className={primary} onClick={() => basket('review')}>Review payment</button> :
        <button className={primary} disabled={incomplete} onClick={pay}>{stage === 'retry' ? 'Retry confirmation' : (customers ? 'Confirm credit · ' : 'Confirm cash received · ') + formatUsd(amount / 100)}</button>}
      {stage === 'review' && <button className={secondary} onClick={() => edit(draft)}>Edit sale</button>}
    </>}
    {draft && draft.revision > 0 && stage === 'edit' && <div className="flex flex-wrap gap-2">
      <button className={secondary} onClick={() => edit(null)}>Back to held sales</button>
      <button className={secondary} onClick={() => { if (window.confirm('Discard this held sale?')) basket('discard') }}>Discard</button>
    </div>}
  </fieldset>
}
