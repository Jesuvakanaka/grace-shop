'use client';

import { LiveMessage } from '@/components/LiveMessage';
import React, { useState } from 'react';
import { MoneyNav } from '@/components/MoneyNav';
import { errorMessage, requestJson } from '@/lib/latest-request';
import { useLatestRecord } from '@/components/useLatestRecord';
import { formatUsd } from '@/lib/day-records';
import { asList, type DebtorAccount } from '@/lib/report-records';

const LOAD_FAILED = 'Debtors unavailable. Check the connection and try again.';
const loadAccounts = (_key: string, signal: AbortSignal) =>
  requestJson<DebtorAccount[]>('/api/debtors', { signal, fallback: LOAD_FAILED, parse: asList<DebtorAccount>(LOAD_FAILED) });

export default function DebtorsPage({ pilot }: { pilot: boolean }) {
  const [channel, setChannel] = useState('CASH');
  const [reference, setReference] = useState('');
  const [key, setKey] = useState('');
  const [selectedDebtor, setSelectedDebtor] = useState<DebtorAccount | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // ZP-1155: one typed request for the list. A failed load says so instead of showing an empty list.
  const accounts = useLatestRecord<DebtorAccount[]>('debtors', loadAccounts, LOAD_FAILED);
  const debtors = accounts.record ?? [];
  const loading = accounts.loading;
  const fetchDebtors = accounts.refresh;

  const handleOpenPaymentModal = (debtor: DebtorAccount) => {
    setChannel('CASH');
    setReference('');
    if (pilot) setKey(crypto.randomUUID());
    setSelectedDebtor(debtor);
    setPaymentAmount('');
    setNotes('');
    setError('');
    setMessage('');
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDebtor) return;
    if (!paymentAmount || isNaN(Number(paymentAmount)) || Number(paymentAmount) <= 0) {
      setError('Please enter a valid payment amount');
      return;
    }
    setError('');
    setSubmitting(true);

    try {
      const res = await fetch(`/api/debtors/${selectedDebtor.id}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(paymentAmount),
          ...(pilot && { channel, requestKey: key, reference: channel === 'CASH' ? undefined : reference }),
          notes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to submit debtor payment');

      setMessage('Payment recorded successfully!');
      setSelectedDebtor(null);
      fetchDebtors();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Something went wrong. Try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const formatCurrency = formatUsd;

  if (!loading && accounts.error) {
    return (
      <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Debtors Directory</h1>
        <MoneyNav />
        <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm max-w-xl">
          {accounts.error} <button type="button" className="btn btn-sm" onClick={accounts.reload}>Retry</button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Debtors Directory</h1>
        <div className="text-center text-slate-500">Loading debtors...</div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
      <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Debtors Directory</h1>
      <MoneyNav />

      <LiveMessage tone="done" className="p-3 bg-brand-olive-50 border border-brand-olive-200 text-brand-olive-700 rounded-lg text-sm max-w-xl">{message}</LiveMessage>

      <div className="card table-container">
        {/* Mobile card list */}
        <div className="md:hidden space-y-2 p-2">
          {debtors.map((d) => (
            <div key={d.id} className="list-row flex-col items-stretch gap-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-slate-900">#{d.id} · {d.customerName} · {d.phoneNumber || 'No phone'}{d.reviewIdentity && <span className="block text-amber-800">Review account — linked sales have different phone numbers</span>}</p>
                  <p className="text-sm text-slate-500">{d.customerPhone || 'No phone'}</p>
                </div>
                <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase shrink-0 ${
                  d.status === 'PAID' ? 'bg-brand-olive-50 text-brand-olive-700' :
                  d.status === 'PART_PAID' ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'
                }`}>
                  {d.status}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-bold font-mono text-amber-700">{formatCurrency(d.outstandingBalance)}</span>
                <button
                  disabled={d.outstandingBalance <= 0}
                  onClick={() => handleOpenPaymentModal(d)}
                  className="btn btn-sm btn-primary"
                >
                  Receive Payment
                </button>
              </div>
            </div>
          ))}
          {!debtors.length && (
            <div className="text-center text-slate-500 py-8">No debtor accounts registered.</div>
          )}
        </div>

        {/* Desktop table. Visibility lives on a wrapper: the `table` class is also
            Tailwind's display:table utility, which overrode `hidden` on the table itself. */}
        <div className="hidden md:block">
        <table className="table w-full" data-testid="debtors-table">
          <thead>
            <tr className="bg-slate-50 text-slate-600">
              <th className="p-2 text-left">Customer Name</th>
              <th className="p-2 text-left">Customer Phone</th>
              <th className="p-2 text-right">Outstanding Balance</th>
              <th className="p-2 text-center">Status</th>
              <th className="p-2 text-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {debtors.map((d) => (
              <tr key={d.id} className="border-t border-slate-200" data-testid="debtor-row" data-customer-name={d.customerName}>
                <td className="p-2 text-slate-900 font-medium">#{d.id} · {d.customerName} · {d.phoneNumber || 'No phone'}{d.reviewIdentity && <span className="block text-amber-800">Review account — linked sales have different phone numbers</span>}</td>
                <td className="p-2 text-slate-500">{d.customerPhone || 'N/A'}</td>
                <td className="p-2 text-right text-amber-700 font-bold font-mono" data-testid="debtor-row-balance">
                  {formatCurrency(d.outstandingBalance)}
                </td>
                <td className="p-2 text-center">
                  <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase ${
                    d.status === 'PAID' ? 'bg-brand-olive-50 text-brand-olive-700' :
                    d.status === 'PART_PAID' ? 'bg-blue-50 text-blue-700' : 'bg-amber-50 text-amber-700'
                  }`}>
                    {d.status}
                  </span>
                </td>
                <td className="p-2 text-center">
                  <button
                    disabled={d.outstandingBalance <= 0}
                    onClick={() => handleOpenPaymentModal(d)}
                    className="btn btn-sm btn-primary"
                    data-testid="debtor-record-payment"
                  >
                    Receive Payment
                  </button>
                </td>
              </tr>
            ))}
            {!debtors.length && (
              <tr>
                <td colSpan={5} className="p-4 text-center text-slate-500">No debtor accounts registered.</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {selectedDebtor && (
        <div className="fixed inset-0 bg-brand-ink/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="card p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
            <h2 className="text-xl font-bold mb-2">Record Payment</h2>
            <p className="text-sm text-slate-400 mb-4">
              Recording payment for customer <strong className="text-slate-900">#{selectedDebtor.id} · {selectedDebtor.customerName}</strong>. Outstanding balance: <strong className="text-slate-900">{formatCurrency(selectedDebtor.outstandingBalance)}</strong>.
            </p>

            <LiveMessage tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm mb-4">{error}</LiveMessage>

            <form onSubmit={handlePaymentSubmit} className="space-y-4" data-testid="debtor-payment-form">
              <div>
                <label htmlFor="debtor-payment-amount" className="label mb-1">Payment Amount (USD)</label>
                <input id="debtor-payment-amount"
                  type="number"
                  max={selectedDebtor.outstandingBalance}
                  step="0.01"
                  className="input w-full"
                  value={paymentAmount}
                  onChange={e => setPaymentAmount(e.target.value)}
                  disabled={submitting}
                  required
                  data-testid="debtor-payment-amount"
                  placeholder="e.g. 50.00"
                />
              </div>

              {pilot && <>
                <label className="block">Received into
                  <select className="input w-full" value={channel} disabled={submitting}
                    onChange={e => { setChannel(e.target.value); setReference(''); }}>
                    <option value="CASH">Cash till</option>
                    <option value="ECOCASH">EcoCash</option>
                    <option value="BANK">Bank</option>
                  </select>
                </label>
                {channel !== 'CASH' && <label className="block">Merchant reference
                  <input required className="input w-full" maxLength={128} value={reference} disabled={submitting}
                    onChange={e => setReference(e.target.value)} />
                  <span className="text-sm">Confirm receipt in the merchant account before recording. Never enter a PIN.</span>
                </label>}
              </>}
              <div>
                <label htmlFor="debtor-payment-notes" className="label mb-1">Notes</label>
                <textarea id="debtor-payment-notes"
                  className="input w-full"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  disabled={submitting}
                  placeholder="Payment remarks..."
                />
              </div>

              <div className="flex justify-end space-x-2 mt-6">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setSelectedDebtor(null)}
                  disabled={submitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                  data-testid="debtor-payment-submit"
                >
                  {submitting ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
