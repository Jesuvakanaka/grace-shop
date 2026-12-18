import { randomUUID } from 'node:crypto'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { available, fundsReport, moveFunds } from '@/lib/accounting/funds'
import { requirePageAccess } from '@/lib/pos/pages'
import { posSalesEnabled } from '@/lib/pos/access'
import { isShopDay } from '@/lib/shop-day'
import { shopToday } from '@/lib/shop-day-db'
import db from '@/lib/db'

const labels = { till: 'Till', bank: 'Bank', wallet: 'EcoCash', cardClearing: 'Unsettled cards' }
function money(value: bigint) {
  const n = value < 0 ? -value : value
  return (value < 0 ? '−' : '') + (n / BigInt(100)).toLocaleString('en-US') + '.' + String(n % BigInt(100)).padStart(2, '0')
}

async function record(form: FormData) {
  'use server'
  const owner = await requirePageAccess('settings')
  if (!posSalesEnabled()) notFound()
  const field = (name: string) => String(form.get(name) ?? '')
  const amount = field('amount')
  try {
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount)) throw new Error('Invalid amount')
    await moveFunds(owner, field('day'), field('from'), field('to'), Math.round(Number(amount) * 100), field('key'))
  } catch (error) {
    if (error instanceof Error && error.message === 'Insufficient balance') redirect('/pos/funds?result=short')
    redirect('/pos/funds?result=check')
  }
  redirect('/pos/funds?result=saved')
}

export default async function Funds({ searchParams }: { searchParams: Promise<{day?: string; result?: string}> }) {
  const owner = await requirePageAccess('report')
  if (!posSalesEnabled()) notFound()
  const today = await shopToday(db)
  const { day = today, result } = await searchParams
  if (!isShopDay(day) || day > today) notFound()
  const { rows, spendable } = await fundsReport(owner, day)
  const options = available.map(code => <option key={code} value={code}>{labels[code]}</option>)
  return <section className="mx-auto max-w-xl space-y-5 p-4">
    <Link className="underline" href="/pos">Back to register</Link>
    <h1 className="text-2xl font-semibold">Money accounts</h1>
    <form className="flex gap-3">
      <input aria-label="Business day" type="date" name="day" defaultValue={day} max={today} required />
      <button className="min-h-11 underline">View day</button>
    </form>
    <p className="text-xl font-medium">Available USD {money(spendable)}</p>
    <p className="text-sm">Posted POS journal only. Unsettled cards are excluded from available funds.</p>
    <div className="overflow-x-auto"><table className="w-full text-right text-sm tabular-nums">
      <thead><tr><th className="text-left">USD</th><th>Opening</th><th>Change</th><th>Closing</th></tr></thead>
      <tbody>{rows.map(row => <tr className="border-t" key={row.code}>
        <th className="py-3 text-left">{labels[row.code]}</th>
        <td>{money(row.opening)}</td><td>{money(row.movement)}</td><td>{money(row.closing)}</td>
      </tr>)}</tbody>
    </table></div>
    {result === 'saved' && <p role="status">Entry recorded.</p>}
    {result === 'short' && <p role="alert">Insufficient funds in the source account.</p>}
    {result === 'check' && <p role="alert">Check the accounting month, amount and accounts. Each account allows one initial deposit.</p>}
    {day === today && <form action={record} className="grid gap-4 rounded-xl border p-4">
      <h2 className="font-semibold">Record a movement today</h2>
      <p className="text-sm">Record money already moved. An initial deposit adds owner capital once and appears in today’s change.</p>
      <input type="hidden" name="key" value={randomUUID()} />
      <input type="hidden" name="day" value={day} />
      <label>From <select className="min-h-11 border" name="from">{options}<option value="opening">Initial deposit</option></select></label>
      <label>To <select className="min-h-11 border" name="to" defaultValue="bank">{options}</select></label>
      <label>USD <input className="min-h-11 w-40 border px-2" required type="number" name="amount" min="0.01" step="0.01" /></label>
      <button className="min-h-11 rounded-lg bg-black text-white">Record entry</button>
    </form>}
  </section>
}
