import { formatUsd } from '@/lib/day-records'

export function receivedCents(value: string) {
  return /^\d{1,8}(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : -1
}

export default function Tender({ due, value, change }: { due: number; value: string; change: (value: string) => void }) {
  const received = receivedCents(value)
  return <div className="space-y-2 rounded-xl bg-slate-50 p-3">
    <p>Cash due · {formatUsd(due / 100)}</p>
    <label className="block">Cash received (USD)
      <input inputMode="decimal" required value={value} onChange={e => change(e.target.value)}
        className="mt-1 w-full rounded border bg-white p-3" />
    </label>
    <button type="button" className="min-h-11 underline" onClick={() => change((due / 100).toFixed(2))}>Exact cash</button>
    <p aria-live="polite" className="font-semibold">{received < 0 || received > 2147483647 ? 'Enter the amount received' :
      received < due ? 'Still due · ' + formatUsd((due - received) / 100) : 'Change · ' + formatUsd((received - due) / 100)}</p>
  </div>
}
