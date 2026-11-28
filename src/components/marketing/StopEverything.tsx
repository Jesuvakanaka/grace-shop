'use client';
// ZP-1120 (MM-15-AC6): one button that stops all marketing, and a plain list of what still has to stop on a platform.
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { mk } from '@/components/marketing/api';
import { Card } from '@/components/marketing/parts';
import { haltWords, type HaltWords } from '@/lib/marketing/halt-words';

interface PendingStop { kind: 'ad' | 'message' | 'post'; id: number; name: string; state: string; todo: string; href: string }
interface Status { halted: boolean; pending: PendingStop[]; paused?: number[]; pauseFailed?: { id: number; error: string }[] }

const KIND: Record<PendingStop['kind'], string> = { ad: 'Ad', message: 'Message', post: 'Post' };

export function StopEverything({ onStopped }: { onStopped?: () => void }) {
  const [s, setS] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<HaltWords | null>(null);

  const load = useCallback(() => { mk<Status>('/api/marketing/halt').then(setS).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);

  const stop = async () => {
    setConfirm(false);
    setBusy(true);
    setError(null);
    try {
      const r = await mk<Status>('/api/marketing/halt', { method: 'POST', body: {} });
      setS(r);
      setDone(haltWords(r));
      onStopped?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not stop everything. Turn live posting off below.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3" data-testid="stop-everything">
      <h2 id="stop" className="font-serif text-xl font-semibold">Stop all marketing</h2>
      <p className="text-sm text-slate-700">
        One press turns live posting off and pauses every running ad. Nothing new is posted, sent or started until you turn live posting on again.
      </p>
      <button type="button" className="btn btn-danger min-h-[44px]" disabled={busy} onClick={() => setConfirm(true)} data-testid="stop-all">
        {busy ? 'Stopping…' : 'Stop all marketing now'}
      </button>
      <div role="status" aria-live="polite">
        {done ? <p className="text-sm font-medium text-slate-900" data-testid="halt-done">{done.done}</p> : null}
        {error ? <p className="text-sm font-medium text-rose-800">{error}</p> : null}
      </div>
      {done?.warning ? (
        <p role="alert" className="rounded-lg border-2 border-rose-700 bg-rose-50 p-3 text-sm font-semibold text-rose-900" data-testid="halt-warning">
          {done.warning}
        </p>
      ) : null}
      {s ? (
        s.pending.length === 0 ? (
          <p className="text-sm text-slate-700" data-testid="nothing-pending">Nothing is still running on a platform.</p>
        ) : (
          <div>
            <h3 className="text-base font-semibold text-slate-900">Still to stop ({s.pending.length})</h3>
            <p className="text-sm text-slate-700">The app cannot finish these by itself. Each one says what to do.</p>
            <ul className="mt-2 space-y-2" data-testid="pending-stops">
              {s.pending.map((p) => (
                <li key={`${p.kind}-${p.id}`} className="rounded-lg border border-slate-200 p-3 text-sm text-slate-800">
                  <p><span className="font-semibold">{KIND[p.kind]}: {p.name}</span></p>
                  <p>{p.state}</p>
                  <p><span className="font-semibold">What to do: </span>{p.todo}</p>
                  <Link href={p.href} className="inline-flex min-h-[44px] items-center font-medium text-indigo-800 underline">Open this {KIND[p.kind].toLowerCase()}</Link>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}
      <ConfirmDialog
        open={confirm}
        variant="danger"
        title="Stop all marketing now?"
        message="This stops new posts and messages, and pauses every running ad, until you turn live posting on again. It does not take back what already went out: published posts and texts already sent stay. Your approved drafts are kept."
        confirmText="Stop all marketing"
        onCancel={() => setConfirm(false)}
        onConfirm={() => void stop()}
      />
    </Card>
  );
}
