'use client';

import { useState } from 'react';
import { useAuth } from '@/components/AuthProvider';

/**
 * Multi-store: which store the back office is showing, and a switch to another store the person works in.
 * Everything on screen (products, sales, cash, marketing) is that store's. One store: just its name.
 */
export function StoreSwitcher({ testId }: { testId: string }) {
  const { user, switchStore } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = user?.store;
  const stores = user?.stores ?? [];
  if (!current) return null;

  if (stores.length <= 1) {
    return (
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" data-testid={testId}>
        <span className="block text-[11px] font-medium uppercase tracking-[0.12em] text-slate-500">Store</span>
        <span className="font-medium">{current.name}</span>
      </p>
    );
  }

  return (
    <div data-testid={testId}>
      <label htmlFor={`${testId}-select`} className="block px-1 text-[11px] font-medium uppercase tracking-[0.12em] text-slate-500">
        Store
      </label>
      <select
        id={`${testId}-select`}
        value={current.key}
        disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          setError('');
          try {
            await switchStore(e.target.value);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not switch store');
            setBusy(false);
          }
        }}
        className="mt-1 w-full min-h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900"
      >
        {stores.map((s) => (
          <option key={s.key} value={s.key}>
            {s.name}
            {s.status === 'LIVE' ? '' : s.status === 'DRAFT' ? ' (not live yet)' : ' (paused)'}
          </option>
        ))}
      </select>
      {error ? (
        <p role="alert" className="mt-1 px-1 text-xs text-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
