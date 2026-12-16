'use client';

import { LiveMessage } from '@/components/LiveMessage';
import React, { useState, useEffect } from 'react';
import { useAuth } from '@/components/AuthProvider';

export default function ExchangeRatePage() {
  const { isOwner } = useAuth();
  const [rate, setRate] = useState('');
  const [history, setHistory] = useState<{ id: number; createdAt: string; rate: number; createdBy: string | null }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/exchange-rate', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Rate history unavailable');
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.activeRate) setRate(String(data.activeRate.rate));
        setHistory(data.history || []);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load exchange rates'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rate || isNaN(Number(rate)) || Number(rate) <= 0) {
      setError('Please enter a valid positive number');
      return;
    }
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const res = await fetch('/api/exchange-rate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rate: Number(rate) })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save exchange rate');
      setMessage('Exchange rate updated successfully!');
      setHistory(rows => [data, ...rows]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save exchange rate');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 space-y-6">
        <h1 className="text-2xl font-bold mb-4">Exchange Rate Settings</h1>
        <div className="text-center text-slate-500">Loading settings...</div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <h1 className="text-2xl font-bold mb-4">Exchange Rate Settings</h1>

      <div className="card max-w-md p-6">
        <h2 className="text-xl font-semibold mb-4 text-slate-900">Set Current Exchange Rate (USD to RMB)</h2>

        <LiveMessage tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm mb-4">{error}</LiveMessage>
        <LiveMessage tone="done" className="p-3 bg-brand-olive-50 border border-brand-olive-200 text-brand-olive-700 rounded-lg text-sm mb-4">{message}</LiveMessage>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="exchange-rate-input" className="label mb-1">RMB per 1 USD (e.g., 7.30)</label>
            <input id="exchange-rate-input"
              type="number"
              step="0.0001"
              disabled={saving || !isOwner}
              className="input w-full"
              placeholder="e.g. 7.3"
              value={rate}
              onChange={e => setRate(e.target.value)}
              data-testid="exchange-rate-input"
              required
            />
          </div>

          {isOwner ? (
            <button
              type="submit"
              disabled={saving}
              className="btn btn-primary w-full"
              data-testid="exchange-rate-save"
            >
              {saving ? 'Saving...' : 'Save Exchange Rate'}
            </button>
          ) : (
            <div className="p-3 bg-brand-cream-100 border text-slate-600 rounded-lg text-sm">
              🔒 Only Owners can update the exchange rate.
            </div>
          )}
        </form>
      </div>

      <div className="card p-6">
        <h2 className="text-xl font-semibold mb-4 text-slate-900">Exchange Rate History</h2>
        <div className="table-container">
          <table className="table w-full" data-testid="exchange-rate-history-table">
            <thead>
              <tr className="bg-brand-cream-100 text-slate-600">
                <th className="p-2 text-left">Date</th>
                <th className="p-2 text-right">Exchange Rate</th>
                <th className="p-2 text-left">Created By</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id} className="border-t border-slate-200 hover:bg-brand-cream-50" data-testid="exchange-rate-history-row">
                  <td className="p-2 text-slate-400">{new Date(h.createdAt).toLocaleString()}</td>
                  <td className="p-2 text-right text-brand-olive font-bold font-mono">{Number(h.rate).toFixed(4)}</td>
                  <td className="p-2 text-slate-400">{h.createdBy || 'System'}</td>
                </tr>
              ))}
              {!history.length && (
                <tr>
                  <td colSpan={3} className="p-4 text-center text-slate-500">No exchange rate history found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
