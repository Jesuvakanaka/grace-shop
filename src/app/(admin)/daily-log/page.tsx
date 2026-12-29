'use client';

import { LiveMessage } from '@/components/LiveMessage';
import React, { useState } from 'react';
import { useShopDay } from '@/components/useShopDay';
import { ShopToday } from '@/components/ShopToday';
import { useLatestRecord } from '@/components/useLatestRecord';
import { SaleForm } from '@/components/daily-log/SaleForm';
import { ExpenseForm } from '@/components/daily-log/ExpenseForm';
import { AccountPaymentForm } from '@/components/daily-log/AccountPaymentForm';
import { errorMessage, requestJson } from '@/lib/latest-request';
import { closedDayMessage } from '@/lib/shop-day';
import type { LogSubmission } from '@/lib/daily-log-payloads';
import { asList, type CreditorAccount, type DebtorAccount, type ProductRow } from '@/lib/report-records';

type LogTab = 'sales' | 'expenses' | 'debtors' | 'creditors';

interface LogOptions {
  products: ProductRow[];
  debtors: DebtorAccount[];
  creditors: CreditorAccount[];
}

const OPTIONS_FAILED = 'Products and accounts unavailable. Check the connection and try again.';
/** The products and accounts the forms choose from, loaded together. */
async function loadOptions(_key: string, signal: AbortSignal): Promise<LogOptions> {
  const get = <T,>(url: string) => requestJson<T[]>(url, { signal, fallback: OPTIONS_FAILED, parse: asList<T>(OPTIONS_FAILED) });
  const [products, debtors, creditors] = await Promise.all([get<ProductRow>('/api/products'), get<DebtorAccount>('/api/debtors'), get<CreditorAccount>('/api/creditors')]);
  return { products, debtors, creditors };
}

// ZP-1155: Daily Log is four forms (sale, expense, debtor payment, creditor payment), each in its own component
// under src/components/daily-log. This page holds the tabs, the shared request and its message or error.
export default function DailyLogPage() {
  const [activeTab, setActiveTab] = useState<LogTab>('sales');
  const [refusals, setRefusals] = useState(0);
  const shop = useShopDay(refusals);
  const options = useLatestRecord<LogOptions>('daily-log', loadOptions, OPTIONS_FAILED);
  const { products = [], debtors = [], creditors = [] } = options.record ?? {};

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  /** Send one form's request. On success the stock and balances shown in the forms are refreshed. */
  const submit = async (req: LogSubmission): Promise<boolean> => {
    setError('');
    setMessage('');
    setSubmitting(true);
    try {
      await requestJson<unknown>(req.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        fallback: req.fallback,
      });
      setMessage(req.success);
      options.refresh();
      return true;
    } catch (err: unknown) {
      setError(errorMessage(err, req.fallback));
      // Refused because something changed (a price, the stock, the day): show the forms what is true now.
      if ((err as { status?: unknown } | null)?.status === 409) {
        options.refresh();
        setRefusals(n => n + 1);
      }
      return false;
    } finally {
      setSubmitting(false);
    }
  };
  const onInvalid = (msg: string) => { setMessage(''); setError(msg); };
  const formProps = (tab: LogTab) => ({ submit, onInvalid, submitting, hidden: activeTab !== tab });

  return (
    <div className="p-6 space-y-6">
      <div className="mb-4">
        <h1 className="text-2xl font-bold">Daily Operations Log</h1>
        {/* ZP-1125: what is recorded now goes on this day (the server's shop day). */}
        <ShopToday shop={shop} className="mt-1" />
      </div>

      {shop?.closed && (
        <p className="p-3 max-w-lg rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-sm" data-testid="daily-log-closed">
          🔒 {closedDayMessage(shop.today, true)}
        </p>
      )}

      {/* Two by two on a phone, so no tab is cut off. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl mb-4">
        {([
          ['sales', '🛒 Record Sale'],
          ['expenses', '💸 Record Expense'],
          ['debtors', '👥 Debtor Payment'],
          ['creditors', '🏢 Creditor Payment'],
        ] as const).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => { setActiveTab(tab); setError(''); setMessage(''); }}
            className={`max-lg:min-h-11 py-2 px-3 rounded-lg text-sm font-medium whitespace-nowrap ${
              activeTab === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <LiveMessage reveal tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm max-w-lg">{error}</LiveMessage>
      <LiveMessage reveal tone="done" className="p-3 bg-brand-olive-50 border border-brand-olive-200 text-brand-olive-700 rounded-lg text-sm max-w-lg">{message}</LiveMessage>

      {options.error && (
        <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm max-w-lg">
          {options.error} <button type="button" className="btn btn-sm" onClick={options.reload}>Retry</button>
        </div>
      )}

      <div className="card p-6 max-w-lg">
        <SaleForm {...formProps('sales')} products={products} debtors={debtors} />
        <ExpenseForm {...formProps('expenses')} />
        <AccountPaymentForm {...formProps('debtors')} kind="debtor"
          accounts={debtors.map(d => ({ id: d.id, label: `#${d.id} · ${d.customerName} · ${d.phoneNumber || 'No phone'} (Owed: $${Number(d.outstandingBalance).toFixed(2)})` }))} />
        <AccountPaymentForm {...formProps('creditors')} kind="creditor"
          accounts={creditors.map(c => ({ id: c.id, label: `#${c.id} · ${c.creditorName} (Owed: $${Number(c.outstandingBalance).toFixed(2)})` }))} />
      </div>
    </div>
  );
}
