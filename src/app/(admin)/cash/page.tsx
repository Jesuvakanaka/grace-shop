'use client';

import { varianceWords } from '@/lib/variance-words';
import { LiveMessage } from '@/components/LiveMessage';
import React, { useState } from 'react';
import { useShopDate } from '@/components/useShopDay';
import { ShopToday } from '@/components/ShopToday';
import { useAuth } from '@/components/AuthProvider';
import { MoneyNav } from '@/components/MoneyNav';
import { useLatestRecord } from '@/components/useLatestRecord';
import { errorMessage, requestJson } from '@/lib/latest-request';
import { asRecord, formatUsd, type CashDayRecord } from '@/lib/day-records';

const LOAD_FAILED = 'Failed to fetch cash position';
const loadCash = (day: string, signal: AbortSignal) =>
  requestJson<CashDayRecord>(`/api/cash?date=${day}`, { signal, fallback: LOAD_FAILED, parse: asRecord<CashDayRecord>(LOAD_FAILED) });

export default function CashPositionPage() {
  const { isOwner } = useAuth();
  // ZP-1125: starts on the server's shop day, not the browser's date.
  const [date, setDate, shop] = useShopDate();
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');

  // Form fields
  const [openingCash, setOpeningCash] = useState('0');
  const [actualCountedCash, setActualCountedCash] = useState('');
  const [otherCashIn, setOtherCashIn] = useState('0');
  const [notes, setNotes] = useState('');
  const fillForm = (d: CashDayRecord | null) => {
    setOpeningCash(String(d?.openingCash || 0));
    setActualCountedCash(d?.actualCountedCash == null ? '' : String(d.actualCountedCash));
    setOtherCashIn(String(d?.otherCashIn || 0));
    setNotes(d?.notes || '');
  };

  // ZP-1153: only the till of the day selected now is shown and saved. A slow answer for an earlier day is dropped,
  // and a failed day clears the form instead of leaving the previous day's figures in it.
  const cash = useLatestRecord<CashDayRecord>(date || null, loadCash, LOAD_FAILED, {
    onLoad: (d) => { fillForm(d); setActionError(''); setMessage(''); },
    onFail: () => { fillForm(null); setMessage(''); },
  });
  const data = cash.record;
  const loading = cash.loading;
  const error = cash.error || actionError;
  /** The day the loaded record belongs to: the selected day once its record is in, otherwise none. */
  const loadedDay = data ? date : null;
  const fetchCashData = () => { setActionError(''); setMessage(''); cash.reload(); };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loadedDay) return;
    setActionError('');
    setMessage('');
    setSaving(true);
    const typed = actualCountedCash.trim() ? Number(actualCountedCash) : null;
    try {
      const d = await requestJson<CashDayRecord>('/api/cash', {
        fallback: 'Failed to save cash position',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: loadedDay,
          fields: {
            openingCash: Number(openingCash),
            // ZP-1689: empty means "not counted". A blank count is only sent to clear one that was saved.
            ...(typed !== null || data?.actualCountedCash != null ? { actualCountedCash: typed } : {}),
            otherCashIn: Number(otherCashIn),
            notes: notes
          }
        })
      });
      cash.replace(loadedDay, d);
      setMessage('Cash position updated successfully!');
    } catch (err: unknown) {
      setActionError(errorMessage(err, 'Failed to save cash position'));
    } finally {
      setSaving(false);
    }
  };

  const formatCurrency = formatUsd;

  // The day picker stays on screen while a day loads or after it failed, so the owner can always move to another day.
  const dayPicker = (
    <>
          <ShopToday shop={shop} className="mb-2" />
          <label className="label mb-1" htmlFor="cash-date">Select Date</label>
          <input 
            id="cash-date"
            data-testid="cash-date"
            type="date" 
            className="input w-full" 
            value={date} 
            onChange={e => setDate(e.target.value)} 
            disabled={saving}
          />
    </>
  );

  if (!loading && !data && error) {
    return (
      <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Cash Position Tracker</h1>
        <div className="max-w-xs">{dayPicker}</div>
        <div role="alert">{error} <button className="btn" onClick={fetchCashData}>Retry</button></div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Cash Position Tracker</h1>
        <div className="max-w-xs">{dayPicker}</div>
        <div className="p-8 text-center text-slate-500">Loading cash position...</div>
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 space-y-4 max-w-4xl mx-auto">
      <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Cash Position Tracker</h1>
      <MoneyNav />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="max-w-xs">
          {dayPicker}
        </div>
      </div>

      <LiveMessage reveal tone="error" className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm max-w-xl">{error}</LiveMessage>
      <LiveMessage reveal tone="done" className="p-3 bg-brand-olive-50 border border-brand-olive-200 text-brand-olive-700 rounded-lg text-sm max-w-xl">{message}</LiveMessage>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card p-6 space-y-6">
          <h2 className="text-lg font-semibold text-slate-900">Daily Cash Position Details</h2>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Opening Cash (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-slate-900">{formatCurrency(data?.openingCash)}</div>
            </div>
            
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Cash Sales (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-brand-olive">+{formatCurrency(data?.cashSales)}</div>
            </div>
            
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Debtor Payments Received (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-brand-olive">+{formatCurrency(data?.debtorPaymentsReceived)}</div>
            </div>
            
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Other Cash In (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-brand-olive">+{formatCurrency(data?.otherCashIn)}</div>
            </div>

            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Expenses Paid (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-rose-600">-{formatCurrency(data?.expensesPaid)}</div>
            </div>

            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-600 text-xs">Cash refunds paid</span>
              <div className="text-lg font-bold font-mono mt-1">−{formatCurrency(data?.refundOut)}</div>
            </div>
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-600 text-xs">Refunds voided</span>
              <div className="text-lg font-bold font-mono mt-1">+{formatCurrency(data?.refundRestored)}</div>
            </div>
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Creditor Payments Made (USD)</span>
              <div className="text-xl font-bold font-mono mt-1 text-rose-600">-{formatCurrency(data?.creditorPaymentsMade)}</div>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-6 flex flex-col md:flex-row gap-4 items-center justify-between">
            <div>
              <span className="text-slate-500 text-sm">Expected Closing Cash</span>
              <div className="text-3xl font-extrabold text-brand-olive font-mono mt-1" data-testid="cash-expected-closing">
                {formatCurrency(data?.expectedClosingCash)}
              </div>
            </div>

            <div>
              <span className="text-slate-500 text-sm">Actual Counted Cash</span>
              <div className="text-3xl font-extrabold text-blue-600 font-mono mt-1" data-testid="cash-actual-counted">
                {data?.actualCountedCash == null ? 'Not counted' : formatCurrency(data?.actualCountedCash)}
              </div>
            </div>

            <div>
              <span className="text-slate-500 text-sm">Variance</span>
              <div className={`text-3xl font-extrabold font-mono mt-1 ${
                (data?.variance || 0) < 0 ? 'text-rose-600' : (data?.variance || 0) > 0 ? 'text-amber-700' : 'text-brand-olive'
              }`} data-testid="cash-variance">
                {data?.variance == null ? 'Not counted' : formatCurrency(data?.variance)}
              </div>
              {varianceWords(data?.variance) && <span className="block text-sm text-slate-600" data-testid="cash-variance-words">{varianceWords(data?.variance)}</span>}
            </div>
          </div>
        </div>

        <div className="card p-6">
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Edit Cash Position</h2>
          
          <form onSubmit={handleUpdate} className="space-y-4" data-testid="cash-position-form">
            <div>
              <label htmlFor="cash-opening-cash" className="label mb-1">Opening Cash (USD)</label>
              <input id="cash-opening-cash"
                type="number"
                step="0.01"
                className="input w-full"
                value={openingCash}
                onChange={e => setOpeningCash(e.target.value)}
                disabled={saving || !isOwner}
                required
                data-testid="cash-opening-cash"
              />
            </div>

            <div>
              <label htmlFor="other-cash-in-usd" className="label mb-1">Other Cash In (USD)</label>
              <input id="other-cash-in-usd"
                type="number"
                step="0.01"
                className="input w-full"
                value={otherCashIn}
                onChange={e => setOtherCashIn(e.target.value)}
                disabled={saving}
              />
            </div>

            <div>
              <label htmlFor="cash-actual-input" className="label mb-1">Actual Counted Cash (USD)</label>
              <input id="cash-actual-input"
                type="number"
                step="0.01"
                className="input w-full"
                value={actualCountedCash}
                onChange={e => setActualCountedCash(e.target.value)}
                disabled={saving}
                placeholder="Not counted"
                aria-describedby="cash-actual-hint"
                data-testid="cash-actual-input"
              />
              <p id="cash-actual-hint" className="mt-1 text-xs text-slate-600">Leave this empty until you count the till. Enter 0 only when the till is empty.</p>
            </div>

            <div>
              <label htmlFor="notes-discrepancies" className="label mb-1">Notes / Discrepancies</label>
              <textarea id="notes-discrepancies"
                className="input w-full h-24"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                disabled={saving}
                placeholder="Explain any variance..."
              />
            </div>

            <button type="submit" disabled={saving || !loadedDay} className="btn btn-primary w-full" data-testid="cash-save-button">
              {saving ? 'Updating...' : 'Save Cash Position'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
