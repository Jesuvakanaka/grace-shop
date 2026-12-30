'use client';

import { varianceWords } from '@/lib/variance-words';
import { LiveMessage } from '@/components/LiveMessage';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { closeQuestion, closedByOther, closingNeeds, countAgainMessage, typedCount } from '@/lib/closing-checks';
import React, { useRef, useState } from 'react';
import { useShopDate } from '@/components/useShopDay';
import { ShopToday } from '@/components/ShopToday';
import { useAuth } from '@/components/AuthProvider';
import { useLatestRecord } from '@/components/useLatestRecord';
import { errorMessage, requestJson } from '@/lib/latest-request';
import { asRecord, formatUsd, type ClosingDayRecord } from '@/lib/day-records';

const LOAD_FAILED = 'Failed to fetch day closing status';
const loadClosing = (day: string, signal: AbortSignal) =>
  requestJson<ClosingDayRecord>(`/api/closing?date=${day}`, { signal, fallback: LOAD_FAILED, parse: asRecord<ClosingDayRecord>(LOAD_FAILED) });

export default function DayClosingPage() {
  const { isOwner } = useAuth();
  // ZP-1125: starts on the server's shop day, not the browser's date.
  const [date, setDate, shop] = useShopDate();
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [message, setMessage] = useState('');
  const [asking, setAsking] = useState(false);
  /** Set while the day reloads after a refused save: the count that was refused (null when none was typed). */
  const refusedCount = useRef<number | null | undefined>(undefined);

  // Form fields
  const [actualCountedCash, setActualCountedCash] = useState('');
  const [stockNotes, setStockNotes] = useState('');
  const [signOffName, setSignOffName] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const fillForm = (d: ClosingDayRecord | null) => {
    setActualCountedCash(d?.actualCountedCash == null ? '' : String(d.actualCountedCash));
    setStockNotes(d?.stockNotes || '');
    setSignOffName(d?.signOffName || '');
    setClosingNotes(d?.closingNotes || '');
  };

  // ZP-1153: only the record of the day selected now is shown, saved or signed off. A slow answer for an earlier
  // day is dropped, and a failed day clears the form instead of leaving the previous day's count in it.
  const closing = useLatestRecord<ClosingDayRecord>(date || null, loadClosing, LOAD_FAILED, {
    onLoad: (d) => {
      const refused = refusedCount.current;
      refusedCount.current = undefined;
      setMessage('');
      if (refused !== undefined && d.status !== 'CLOSED') {
        // ZP-1686: the figures moved while the owner was closing. Keep what was typed, except the count.
        setActualCountedCash('');
        setActionError(countAgainMessage(refused));
        return;
      }
      fillForm(d);
      setActionError(refused !== undefined ? closedByOther(d) : d.staleCount != null ? countAgainMessage(d.staleCount) : '');
    },
    onFail: () => { refusedCount.current = undefined; fillForm(null); setMessage(''); },
  });
  const data = closing.record;
  const loading = closing.loading;
  const error = closing.error || actionError;
  /** The day the loaded record belongs to: the selected day once its record is in, otherwise none. */
  const loadedDay = data ? date : null;
  const fetchClosingData = () => { setActionError(''); setMessage(''); closing.reload(); };
  /** The server refused because the day changed since it was loaded: load it again and say so. False for other errors. */
  const figuresMoved = (err: unknown): boolean => {
    if ((err as { status?: unknown } | null)?.status !== 409) return false;
    refusedCount.current = typedCount(actualCountedCash);
    closing.reload();
    return true;
  };
  const draftBody = (day: string) => JSON.stringify({
    dateStr: day,
    reviewed: data?.reviewed,
    actualCountedCash: actualCountedCash.trim() ? Number(actualCountedCash) : null,
    stockNotes,
    signOffName,
    closingNotes
  });

  /** What is still missing before the day can be closed, or null. */
  const needs = closingNeeds(actualCountedCash, signOffName);
  const question = asking && loadedDay ? closeQuestion(loadedDay, data?.expectedClosingCash ?? 0, typedCount(actualCountedCash) ?? 0) : null;

  const handleSaveDraft = async () => {
    if (!loadedDay) return;
    setActionError('');
    setMessage('');
    setSaving(true);
    try {
      const d = await requestJson<ClosingDayRecord>('/api/closing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: draftBody(loadedDay),
        fallback: 'Failed to save closing draft',
      });
      closing.replace(loadedDay, d);
      setMessage('Closing draft saved successfully!');
    } catch (err: unknown) {
      if (!figuresMoved(err)) setActionError(errorMessage(err, 'Failed to save closing draft'));
    } finally {
      setSaving(false);
    }
  };

  const handleFinalize = () => {
    if (!isOwner) {
      setActionError('Only owners can finalize the day closing.');
      return;
    }
    if (!loadedDay) return;
    if (needs) return;
    setActionError('');
    setMessage('');
    setAsking(true);
  };

  /** The owner has read the figures and said yes: save the draft, then lock the day. */
  const closeDay = async () => {
    setAsking(false);
    if (!loadedDay) return;
    setSaving(true);
    try {
      const post = (url: string, body: string, fallback: string) =>
        requestJson<ClosingDayRecord>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, fallback });
      const draft = await post('/api/closing', draftBody(loadedDay), 'Failed to save closing state');
      const closed = await post(`/api/closing/${draft.id}/close`,
        JSON.stringify({ signOffName, revision: draft.updatedAt, actualCountedCash: Number(actualCountedCash) }), 'Failed to finalize closing');
      closing.replace(loadedDay, closed);
      setMessage('Day closing locked and finalized!');
    } catch (err: unknown) {
      if (!figuresMoved(err)) setActionError(errorMessage(err, 'Failed to finalize closing'));
    } finally {
      setSaving(false);
    }
  };

  const formatCurrency = formatUsd;

  // The day picker stays on screen while a day loads or after it failed, so the owner can always move to another day.
  const dayPicker = (
    <>
        <ShopToday shop={shop} className="mb-2" />
        <label className="label mb-1" htmlFor="closing-date">Select Operations Date</label>
        <input 
          id="closing-date"
          data-testid="closing-date"
          type="date" 
          className="input w-full max-w-xs" 
          value={date} 
          onChange={e => setDate(e.target.value)} 
          disabled={saving}
        />
    </>
  );

  if (!loading && !data && error) {
    return (
      <div className="p-6 space-y-6">
        <h1 className="text-2xl font-bold">End-of-Day Closing Ledger</h1>
        <div className="mb-4">{dayPicker}</div>
        <div role="alert">{error} <button className="btn" onClick={fetchClosingData}>Retry</button></div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-6 space-y-6">
        <h1 className="text-2xl font-bold">End-of-Day Closing Ledger</h1>
        <div className="mb-4">{dayPicker}</div>
        <div className="text-center text-slate-500">Loading closing ledger...</div>
      </div>
    );
  }

  const isClosed = data?.status === 'CLOSED';

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-between items-center mb-4">
        <h1 className="text-2xl font-bold">End-of-Day Closing Ledger</h1>
        <div data-testid="closing-status-badge">
          <span className={`px-3 py-1 rounded text-sm font-bold uppercase ${
            isClosed ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`} data-testid="closing-status">
            {data?.status || 'DRAFT'}
          </span>
        </div>
      </div>

      <div className="mb-4">
        {dayPicker}
        {data?.dayNote && (
          <p className="mt-2 p-3 max-w-xl rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-sm" data-testid="closing-day-note">{data.dayNote}</p>
        )}
      </div>

      <LiveMessage reveal tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm max-w-xl">{error}</LiveMessage>
      <LiveMessage reveal tone="done" className="p-3 bg-brand-olive-50 border border-brand-olive-200 text-brand-olive-700 rounded-lg text-sm max-w-xl">{message}</LiveMessage>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 card p-6 space-y-6">
          <h2 className="text-lg font-semibold text-slate-900">Daily Totals Summary (USD)</h2>
          
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Opening Cash</span>
              <div className="text-lg font-bold font-mono text-slate-900 mt-1">{formatCurrency(data?.openingCash)}</div>
            </div>
            
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Cash Sales</span>
              <div className="text-lg font-bold font-mono text-brand-olive-700 mt-1">+{formatCurrency(data?.totalCashSales)}</div>
            </div>
            
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Credit Sales</span>
              <div className="text-lg font-bold font-mono text-amber-800 mt-1">{formatCurrency(data?.totalCreditSales)}</div>
            </div>
            
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Cash expenses</span>
              <div className="text-lg font-bold font-mono text-rose-700 mt-1">-{formatCurrency(data?.cashExpenses)}</div>
            </div>

            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Debtors Received</span>
              <div className="text-lg font-bold font-mono text-brand-olive-700 mt-1">+{formatCurrency(data?.debtorPaymentsReceived)}</div>
            </div>

             <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-600 text-xs">Cash refunds paid</span>
              <div className="text-lg font-bold font-mono mt-1">−{formatCurrency(data?.refundOut)}</div>
            </div>
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-600 text-xs">Refunds voided</span>
              <div className="text-lg font-bold font-mono mt-1">+{formatCurrency(data?.refundRestored)}</div>
            </div>
            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-600 text-xs">Other cash in</span>
              <div className="text-lg font-bold font-mono mt-1">+{formatCurrency(data?.otherCashIn)}</div>
            </div>
           <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Creditors Paid</span>
              <div className="text-lg font-bold font-mono text-rose-700 mt-1">-{formatCurrency(data?.creditorPaymentsMade)}</div>
            </div>

            <div className="p-3 bg-brand-cream-100 rounded-lg border border-slate-200">
              <span className="text-slate-500 text-xs">Items Sold Count</span>
              <div className="text-lg font-bold text-slate-900 mt-1">{data?.totalItemsSold || 0}</div>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <span className="text-slate-500 text-sm">Expected Closing Cash</span>
              <div className="text-2xl font-extrabold text-brand-olive font-mono mt-1" data-testid="closing-expected-cash">
                {formatCurrency(data?.expectedClosingCash)}
              </div>
            </div>

            <div>
              <span className="text-slate-500 text-sm">Actual Counted Cash</span>
              <div className="text-2xl font-extrabold text-sky-700 font-mono mt-1">
                {data?.actualCountedCash == null ? 'Not counted' : formatCurrency(data?.actualCountedCash)}
              </div>
            </div>

            <div>
              <span className="text-slate-500 text-sm">Variance</span>
              <div className={`text-2xl font-extrabold font-mono mt-1 ${
                (data?.cashVariance || 0) < 0 ? 'text-rose-700' : (data?.cashVariance || 0) > 0 ? 'text-amber-700' : 'text-brand-olive'
              }`} data-testid="closing-variance">
                {data?.cashVariance == null ? 'Not counted' : formatCurrency(data?.cashVariance)}
              </div>
              {varianceWords(data?.cashVariance) && <span className="block text-sm text-slate-600" data-testid="closing-variance-words">{varianceWords(data?.cashVariance)}</span>}
            </div>
          </div>
        </div>

        <div className="card p-6" data-testid="closing-form">
          <h2 className="text-lg font-semibold text-slate-900 mb-4">{isClosed ? 'Signoff Details (🔒 Locked)' : 'Finalize Day Closing'}</h2>
          
          <div className="space-y-4">
            <div>
              <label htmlFor="closing-actual-cash" className="label mb-1">Actual Counted Cash (USD)</label>
              <input id="closing-actual-cash"
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                className="input w-full"
                value={actualCountedCash}
                onChange={e => setActualCountedCash(e.target.value)}
                disabled={saving || isClosed}
                required
                data-testid="closing-actual-cash"
              />
            </div>

            <div>
              <label htmlFor="closing-signoff-name" className="label mb-1">Manager Sign-off Name</label>
              <input id="closing-signoff-name"
                type="text"
                className="input w-full"
                value={signOffName}
                onChange={e => setSignOffName(e.target.value)}
                disabled={saving || isClosed}
                required
                placeholder="Manager signature name"
                data-testid="closing-signoff-name"
              />
            </div>

            <div>
              <label htmlFor="stock-verification-notes" className="label mb-1">Stock Verification Notes</label>
              <textarea id="stock-verification-notes"
                className="input w-full"
                value={stockNotes}
                onChange={e => setStockNotes(e.target.value)}
                disabled={saving || isClosed}
                placeholder="e.g. Physical counts matching..."
              />
            </div>

            <div>
              <label htmlFor="closing-remarks" className="label mb-1">Closing Remarks</label>
              <textarea id="closing-remarks"
                className="input w-full"
                value={closingNotes}
                onChange={e => setClosingNotes(e.target.value)}
                disabled={saving || isClosed}
                placeholder="General notes..."
              />
            </div>

            {!isClosed && (
              <div className="flex gap-2 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={saving || !loadedDay}
                  className="btn btn-secondary flex-1"
                  data-testid="closing-save-draft"
                >
                  Save Draft
                </button>
                {isOwner && (
                  <button
                    type="button"
                    onClick={handleFinalize}
                    disabled={saving || !loadedDay || !!needs}
                    aria-describedby={needs ? 'closing-needs' : undefined}
                    className="btn btn-danger flex-1"
                    data-testid="closing-close-button"
                  >
                    Close Day
                  </button>
                )}
              </div>
            )}
            
            {!isClosed && isOwner && needs && (
              <p id="closing-needs" className="text-sm text-slate-600" data-testid="closing-needs">{needs}</p>
            )}

            {isClosed && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm text-center font-bold">
                🔒 Day is closed and transaction editing is locked.
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={question !== null}
        title={question?.title ?? ''}
        message={question?.message ?? ''}
        confirmText="Close day"
        variant="danger"
        onConfirm={closeDay}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
