'use client';
// ZP-1131 Quick post Connections: the places Quick post uses first, every other place folded under "More places".
// Each place shows its name, its state in plain words and one line on what you need; the usual platform wait sits
// behind a small disclosure. Test appears only where something is saved, and checks what is saved here (it never
// contacts the platform). Connecting itself stays in the Channels page, which holds the keys.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { mk, type ChannelItem } from '@/components/marketing/api';
import { ErrorNote, Loading } from '@/components/marketing/parts';
import { QUICK_PLACES, STATE_LABEL, connectionInfo, connectionState, isReady, readyCount, type ConnectionState, type ConnectionTest } from '@/lib/marketing/quick-connections';

const STATE_CLASS: Record<ConnectionState, string> = {
  READY: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  BY_HAND: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PROBLEM: 'bg-rose-50 text-rose-800 border-rose-200',
  NOT_CONNECTED: 'bg-amber-50 text-amber-800 border-amber-200',
  COMING_SOON: 'bg-slate-50 text-slate-600 border-slate-200',
};
const ORDER: ConnectionState[] = ['PROBLEM', 'READY', 'BY_HAND', 'NOT_CONNECTED', 'COMING_SOON'];
const sortByState = (xs: ChannelItem[]) => [...xs].sort((a, b) => ORDER.indexOf(connectionState(a)) - ORDER.indexOf(connectionState(b)));

export default function QuickConnectionsPage() {
  const [items, setItems] = useState<ChannelItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, ConnectionTest | 'busy'>>({});

  useEffect(() => {
    mk<{ channels: ChannelItem[] }>('/api/marketing/channels').then((d) => setItems(d.channels)).catch((e) => setError(e.message));
  }, []);

  const test = async (kind: string) => {
    setTests((t) => ({ ...t, [kind]: 'busy' }));
    try {
      const d = await mk<{ test: ConnectionTest }>('/api/marketing/quick/connections/test', { method: 'POST', body: { kind } });
      setTests((t) => ({ ...t, [kind]: d.test }));
    } catch (e) {
      setTests((t) => ({ ...t, [kind]: { kind, ok: false, checks: [{ text: e instanceof Error ? e.message : 'Could not test.', ok: false }], note: '' } }));
    }
  };

  if (!items) return error ? <ErrorNote message={error} /> : <Loading />;
  const { ready, total, connected, byHand } = readyCount(items);
  const quick = sortByState(items.filter((c) => (QUICK_PLACES as readonly string[]).includes(c.kind)));
  const more = sortByState(items.filter((c) => !(QUICK_PLACES as readonly string[]).includes(c.kind)));

  const row = (c: ChannelItem) => {
    const st = connectionState(c);
    const info = connectionInfo(c.kind);
    const t = tests[c.kind];
    const saved = st === 'READY' || st === 'PROBLEM';
    return (
      <li key={c.kind} className="py-3" data-testid={`conn-${c.kind}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-semibold text-slate-900">{c.label}</h3>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATE_CLASS[st]}`} data-testid={`conn-state-${c.kind}`}>{isReady(st) ? '✓ ' : ''}{STATE_LABEL[st]}</span>
          {saved && c.connector && (
            <button type="button" className="btn btn-secondary ml-auto inline-flex min-h-11 items-center" disabled={t === 'busy'} onClick={() => test(c.kind)} data-testid={`conn-test-${c.kind}`}>
              {t === 'busy' ? 'Testing…' : 'Test'}
            </button>
          )}
        </div>
        <p className="mt-1 text-sm text-slate-600"><span className="text-slate-500">What you need:</span> {info.need}</p>
        <details className="text-sm text-slate-600">
          <summary className="min-h-11 cursor-pointer py-2.5 text-slate-500">How long it takes</summary>
          <p className="pb-1">{info.wait}</p>
        </details>
        <div aria-live="polite">
          {t && t !== 'busy' && (
            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" data-testid={`conn-result-${c.kind}`}>
              <ul className="grid gap-1">{t.checks.map((x) => <li key={x.text} className={x.ok ? 'text-emerald-700' : 'text-amber-800'}>{x.ok ? '✓' : '!'} {x.text}</li>)}</ul>
              {t.note && <p className="mt-1 text-xs text-slate-500">{t.note}</p>}
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-4" data-testid="quick-connections">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/marketing/quick" className="inline-flex min-h-11 items-center text-sm text-brand-olive-700 underline">Back to Quick post</Link>
        <p className="ml-auto text-sm" data-testid="quick-ready">
          <span className="font-semibold">Ready: {ready} of {total}</span>
          <span className="text-slate-500"> ({connected} connected, {byHand} you post yourself)</span>
        </p>
      </div>
      <p className="text-sm text-slate-600">
        Sending is in test mode, so nothing goes out from here. Keys are entered in <Link className="inline-link" href="/marketing/channels">Channels</Link>.
      </p>
      <ErrorNote message={error} />
      <section className="rounded-xl border border-slate-200 bg-white px-4" aria-labelledby="conn-quick">
        <h2 id="conn-quick" className="pt-4 font-semibold">Used by Quick post</h2>
        <ul className="divide-y divide-slate-100">{quick.map(row)}</ul>
      </section>
      <details className="rounded-xl border border-slate-200 bg-white px-4" data-testid="conn-more">
        <summary className="min-h-11 cursor-pointer py-3 font-semibold">More places ({more.length})</summary>
        <ul className="divide-y divide-slate-100">{more.map(row)}</ul>
      </details>
    </div>
  );
}
