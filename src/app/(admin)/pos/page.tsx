import Evidence from './Evidence'
import History from './History'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requirePageAccess } from '@/lib/pos/pages'
import { posSalesEnabled } from '@/lib/pos/access'
import { openPeriod } from '@/lib/accounting/journal'
import db from '@/lib/db'
import { shopToday } from '@/lib/shop-day-db'
import { shopDayDate } from '@/lib/shop-day'
import Lookup from './Lookup'

async function startMonth(form: FormData) {
  'use server'
  const actor = await requirePageAccess('settings')
  if (!posSalesEnabled()) notFound()
  const today = await shopToday(db)
  if (form.get('month') === today.slice(0, 7)) {
    await openPeriod(actor, today)
  }
  revalidatePath('/pos')
}

async function Period() {
  const month = (await shopToday(db)).slice(0, 7)
  const period = await db.accountingPeriod.findFirst({ where: { month: shopDayDate(month + '-01') } })
  if (period) return period.lockedAt ? <p>Sales closed for {month}.</p> : null
  return <form action={startMonth} className="rounded-lg border p-4">
    <p>Open the accounting month before recording sales.</p>
    <button name="month" value={month} className="min-h-11 underline">Open {month}</button>
  </form>
}

export default async function RegisterPage() {
  const session = await requirePageAccess('register')
  const checkout = posSalesEnabled()
  return <section className="mx-auto max-w-xl p-6 space-y-6">
    <h1 className="text-2xl font-semibold">Point of sale</h1>
    {checkout && session.role === 'OWNER' && <Period />}
    {checkout && session.role === "OWNER" && <Link className="block underline" href="/pos/funds">Money accounts</Link>}
    <Lookup staff={session.role === 'STAFF'} checkout={checkout} />
    {checkout && <Link className="block min-h-11 underline" href="/debtors">Collect a customer repayment</Link>}
    <Link className="block min-h-11 underline" href="/receipts">Find or reprint a receipt</Link>
    <Evidence owner={session.role === 'OWNER'} />
    {session.role === 'OWNER' && <History />}
    <Link className="inline-flex min-h-11 items-center underline" href="/daily-log">Record a sale in Daily Log</Link>
  </section>
}
