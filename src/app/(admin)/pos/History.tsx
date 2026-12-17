'use client'

import { useState } from 'react'
import { declineReasons, reasons } from '@/lib/pos/reasons'
import { formatUsd } from '@/lib/day-records'

type Entry = {
  id: number; actor: string; action: string; reference: string; reason: string; occurredAt: string
  before: Record<string, number | string>; after: Record<string, number | string>
  decision: { id: number } | null; requestId: number | null
}

function details(values: Entry['before']) {
  if ('cents' in values) return (values.variantId ? 'Variant #' + values.variantId + ' · ' : '') + formatUsd(Number(values.cents) / 100)
  return Object.entries(values).map(([key, value]) =>
    key.replace(/([A-Z])/g, ' $1').toLowerCase() + ' ' + (value ?? 'unset')).join(' · ')
}

export default function History() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function load(older = false, decision?: object) {
    setBusy(true)
    setMessage('')
    try {
      if (decision) {
        const res = await fetch('/api/pos/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(decision) })
        if (!res.ok) return setMessage((await res.json()).error)
      }
      const res = await fetch('/api/pos/audit' + (older ? '?before=' + entries.at(-1)?.id : ''), { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const rows: Entry[] = await res.json()
      setEntries(older ? [...entries, ...rows] : rows)
      if (!rows.length) setMessage('No further activity.')
    } catch {
      setMessage('Unable to confirm activity. Refresh before retrying.')
    } finally {
      setBusy(false)
    }
  }
  return <section className="space-y-3">
    <button className="min-h-11 underline" disabled={busy} onClick={() => load()}>
      {entries.length ? 'Refresh approvals and activity' : 'View approvals and activity'}
    </button>
    <p role="status">{message}</p>
    {entries.map(row => <article className="space-y-2 rounded-xl bg-white p-4" key={row.id}>
      <h2 className="font-semibold">#{row.id} · {row.action.replaceAll('_', ' ').toLowerCase()}</h2>
      <p>{row.reference} · {row.reason}</p>
      <p>{details(row.before)} {details(row.before) && '→'} {details(row.after)}</p>
      <p className="text-sm">{row.actor} · {new Date(row.occurredAt).toLocaleString()}</p>
      {row.requestId && <p>For request #{row.requestId}</p>}
      {row.decision && <p>Reviewed in #{row.decision.id}</p>}
      {row.action === 'DISCOUNT_REQUESTED' && !row.decision && <form className="space-y-2" onSubmit={e => {
        e.preventDefault()
        const reason = new FormData(e.currentTarget).get('reason')
        const action = reasons.some(r => r === reason) ? 'DISCOUNT_APPROVED' : 'DISCOUNT_DECLINED'
        load(false, { requestId: row.id, reason, action })
      }}>
        <p className="text-sm">Records a decision only. The selling price stays unchanged.</p>
        <select required defaultValue="" className="w-full rounded border p-3" aria-label="Decision and reason" name="reason">
          <option value="">Choose decision and reason</option>
          {reasons.map(r => <option key={r} value={r}>Approve · {r}</option>)}
          {declineReasons.map(r => <option key={r} value={r}>Decline · {r}</option>)}
        </select>
        <button className="min-h-11 rounded-lg bg-slate-900 px-4 text-white" disabled={busy}>Confirm decision</button>
      </form>}
    </article>)}
    {entries.length > 0 && entries.length % 50 === 0 &&
      <button className="min-h-11 underline" disabled={busy} onClick={() => load(true)}>Older activity</button>}
  </section>
}
