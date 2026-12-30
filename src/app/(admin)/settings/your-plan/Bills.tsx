'use client';

// ZP-1676: the owner's bills from Vyra: what waits, what is paid, and the way to a new one.
import Link from 'next/link';
import { useState } from 'react';
import { money, type Billing, type BillState } from '@/lib/plans/bill';
import { dayText } from '@/lib/plans/words';

export const BILL_WORDS: Record<BillState, { title: string; look: string }> = {
  open: { title: 'To pay', look: 'bg-amber-100 text-amber-900' },
  said: { title: 'We are checking your payment', look: 'bg-amber-100 text-amber-900' },
  late: { title: 'Too late to pay', look: 'badge-neutral' },
  paid: { title: 'Paid', look: 'badge-success' },
  returned: { title: 'Money went back', look: 'badge-neutral' },
  cancelled: { title: 'Cancelled', look: 'badge-neutral' },
};
export function TestNote() {
  return <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" data-testid="bill-test">This is a test copy. Do not pay: no bill here is real.</p>;
}
const FIRST = 4;

export function Bills({ billing }: { billing: Billing }) {
  const [all, setAll] = useState(false);
  const { bills } = billing, shown = all ? bills : bills.filter((b) => ['open', 'said'].includes(b.state) || bills.indexOf(b) < FIRST);
  return (
    <section id="bills" className="card flex scroll-mt-20 flex-col gap-3" aria-label="Pay Vyra" data-testid="bills">
      <h2 className="m-0 text-base font-semibold text-slate-900">Pay Vyra</h2>
      {billing.test && <TestNote />}
      <p className="m-0 text-sm text-slate-700">You choose, get a bill and pay it yourself. Nothing is taken by itself.</p>
      {bills.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {shown.map((b) => (
            <li key={b.number}>
              <Link href={`/settings/your-plan/bills/${b.number}`} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2 text-slate-900" data-testid={`bill-${b.number}`}>
                <span className="min-w-0">
                  <span className={`badge ${BILL_WORDS[b.state].look}`}>{BILL_WORDS[b.state].title}</span>
                  <span className="mt-1 block text-xs text-slate-600">{b.number}, {dayText(b.day)}</span>
                </span>
                <span className="shrink-0 text-base font-semibold">{money(b.cents)}<span aria-hidden="true" className="ml-2 text-slate-400">›</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {shown.length < bills.length && <button type="button" className="link-btn self-start" onClick={() => setAll(true)}>Show older bills</button>}
      <Link href="/settings/your-plan/pay" className="btn btn-primary min-h-12 w-full" data-testid="bill-new">Pay for my website</Link>
    </section>
  );
}
