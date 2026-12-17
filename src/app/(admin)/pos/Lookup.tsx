'use client'

import CashSale from './CashSale'
import Discount from './Discount'
import Scanner from './Scanner'
import { addLabel, type Draft, type Label } from '@/lib/pos/basket'
import { useCallback, useRef, useState } from 'react'
import { formatUsd } from '@/lib/day-records'

type Option = { id: number; sku: string; size: string | null; colour: string | null; quantity: number; sellingPriceUsd: string | null }
type Item = { variants: Option[]; id: number; productName: string; itemNumber: string; sellingPriceUsd: number; currentQuantity: number }

export default function Lookup({ staff, checkout }: { staff: boolean; checkout: boolean }) {
  const [scanning, setScanning] = useState(false)
  const [label, setLabel] = useState<Label | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [locked, setLocked] = useState(false)
  const [code, setCode] = useState('')
  const [item, setItem] = useState<Item | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lookupLabel = useCallback(async (value: string) => {
    setScanning(false)
    setLabel(null)
    setItem(null)
    setBusy(true)
    setMessage('')
    setCode('')
    try {
      if (!/^(?:V:)?[A-Z0-9][A-Z0-9._-]*$/i.test(value.trim()) || value.trim().length > 64) {
        setMessage('Invalid label or SKU')
        return
      }
      const response = await fetch('/api/pos/labels?code=' + encodeURIComponent(value.trim()), { cache: 'no-store' })
      if (response.ok) {
        const match: Label = await response.json()
        if (!checkout) setLabel(match)
        else {
          const basket = draft ?? { id: crypto.randomUUID(), revision: 0, lines: [] }
          try {
            setDraft({ ...basket, lines: addLabel(basket.lines, match) })
            setMessage('Added ' + match.sku)
          } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Unable to add item.')
          }
        }
      }
      else setMessage(response.status === 404 ? 'Unknown or retired label' : 'Unable to verify label')
    } catch {
      setMessage('Check your connection and try again.')
    } finally {
      setBusy(false)
    }
    requestAnimationFrame(() => input.current?.focus())
  }, [checkout, draft])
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
  return <>
  <fieldset disabled={locked} className="min-w-0 space-y-3">
  {scanning && <Scanner onCode={lookupLabel} onClose={() => setScanning(false)} />}
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!busy) lookupLabel(code) }}>
      <button disabled={busy || scanning} type="button" className="min-h-12 w-full rounded-lg bg-slate-900 text-white"
        onClick={() => { setLabel(null); setItem(null); setMessage(''); setScanning(true) }}>Scan QR or barcode</button>
      <label className="block" htmlFor="code">Label code or SKU</label>
      <div className="flex gap-2">
        <input ref={input} id="code" value={code} required maxLength={64} autoComplete="off" readOnly={busy}
          className="min-w-0 flex-1 rounded-lg border bg-white p-3"
          onChange={event => { setCode(event.target.value); setLabel(null); setItem(null); setMessage('') }} />
        <button disabled={busy} className="min-h-11 rounded-lg border px-4">{checkout ? 'Add' : 'Find size'}</button>
      </div>
    </form>
  </fieldset>
  <p role="status" className="break-words text-sm">{message}</p>
  {checkout && <CashSale staff={staff} busy={busy || scanning} setBusy={setBusy} draft={draft}
    setDraft={setDraft} setLocked={setLocked} notify={setMessage} />}
  {label && <section aria-live="polite" className="space-y-2 rounded-xl bg-white p-5">
    <h2 className="font-semibold">{label.productName}</h2>
    <p>{[label.colour, label.size, label.sku].filter(Boolean).join(' · ')}</p>
    <p>{formatUsd(label.sellingPriceUsd)} · {label.quantity ? label.quantity + ' in stock' : 'Sold out'}</p>
    {!staff && <PrintLabel id={label.id} />}
  </section>}
  <fieldset disabled={locked} className="min-w-0 space-y-3">
  <form className="space-y-4" onSubmit={async event => {
    event.preventDefault()
    if (busy || scanning) return
    setLabel(null)
    setCode('')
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
      <input required maxLength={128} disabled={busy || scanning} id="item" name="item" autoComplete="off"
        onChange={() => { setLabel(null); setCode(''); setItem(null); setMessage('') }} className="min-w-0 flex-1 rounded-lg border bg-white p-3" />
      <button className="min-h-11 rounded-lg bg-slate-900 px-4 text-white" disabled={busy}>{busy ? 'Looking up…' : 'Look up'}</button>
    </div>
    <div aria-live="polite">
      {item && <div className="rounded-xl bg-white p-5 space-y-2">
        <p className="font-semibold">{item.productName} · {item.itemNumber}</p>
        <p>{formatUsd(item.sellingPriceUsd)} · {item.currentQuantity} in stock</p>
      </div>}
    </div>
  </form>
  {item?.variants.map(option => <section key={option.id + '-' + option.quantity} className="rounded-xl border bg-white p-4">
    <h2 className="font-semibold">{[option.colour, option.size, option.sku].filter(Boolean).join(' · ')}</h2>
    <p>{formatUsd(Number(option.sellingPriceUsd ?? item.sellingPriceUsd))} · {option.quantity} in stock</p>
    {checkout && <button disabled={busy} className="min-h-11 pr-4 underline"
      onClick={() => lookupLabel(option.sku)}>Select for sale</button>}
    {!staff && <PrintLabel id={option.id} />}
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
  </fieldset>
  {staff && !checkout && item && <Discount productId={item.id} />}
  </>
}

function PrintLabel({ id }: { id: number }) {
  return <a className="inline-flex min-h-11 items-center underline" target="_blank" rel="noopener noreferrer"
    href={'/api/pos/labels/' + id + '/print'}>Print label</a>
}
