'use client';
// ZP-1131 Quick post Connections: one list of every channel, with its state, what you need in plain words,
// the usual platform wait, and a Test button that checks what is saved here (it never contacts the platform).
// Connecting itself stays in the Channels page, which holds the keys.
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { mk, type ChannelItem } from '@/components/marketing/api';
import { Card, ErrorNote, Loading } from '@/components/marketing/parts';
import { STATE_LABEL, connectionInfo, connectionState, isReady, readyCount, type ConnectionState, type ConnectionTest } from '@/lib/marketing/quick-connections';

const STATE_CLASS: Record<ConnectionState, string> = {
  READY: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  BY_HAND: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PROBLEM: 'bg-rose-50 text-rose-800 border-rose-200',
  NOT_CONNECTED: 'bg-amber-50 text-amber-800 border-amber-200',
  COMING_SOON: 'bg-slate-50 text-slate-600 border-slate-200',
};
const ORDER: ConnectionState[] = ['PROBLEM', 'NOT_CONNECTED', 'READY', 'BY_HAND', 'COMING_SOON'];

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
  const { ready, total } = readyCount(items);
  const sorted = [...items].sort((a, b) => ORDER.indexOf(connectionState(a)) - ORDER.indexOf(connectionState(b)));

  return (
    <div className="space-y-4" data-testid="quick-connections">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/marketing/quick" className="inline-flex min-h-11 items-center text-sm text-brand-olive-700 underline">Back to Quick post</Link>
        <p className="ml-auto text-sm font-semibold" data-testid="quick-ready">Ready: {ready} of {total}</p>
      </div>
      <p className="text-sm text-slate-600">
        Every place VYRA can be marketed. &quot;Ready: you post it&quot; needs no keys: the hub prepares the words, photo and clip and you post them from your phone.
        Keys are entered in <Link className="underline" href="/marketing/channels">Channels</Link>. Sending is still in test mode, so nothing goes out from here.
      </p>
      <ErrorNote message={error} />
      <div className="grid gap-3">
        {sorted.map((c) => {
          const st = connectionState(c);
          const info = connectionInfo(c.kind);
          const t = tests[c.kind];
          return (
            <Card key={c.kind}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid={`conn-${c.kind}`}>
                <h3 className="font-semibold text-slate-900">{c.label}</h3>
                <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATE_CLASS[st]}`} data-testid={`conn-state-${c.kind}`}>{isReady(st) ? '✓ ' : ''}{STATE_LABEL[st]}</span>
                <span className="text-xs text-slate-500">{info.useFor}</span>
                <div className="ml-auto flex gap-2">
                  {c.mode === 'api' && c.connector && st !== 'READY' && <Link href="/marketing/channels" className="btn btn-secondary min-h-11 inline-flex items-center">Connect</Link>}
                  {c.mode === 'api' && c.connector && <button type="button" className="btn btn-secondary min-h-11 inline-flex items-center" disabled={t === 'busy'} onClick={() => test(c.kind)} data-testid={`conn-test-${c.kind}`}>{t === 'busy' ? 'Testing…' : 'Test'}</button>}
                </div>
              </div>
              <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[8rem_1fr]">
                <dt className="text-slate-500">What you need</dt><dd>{info.need}</dd>
                <dt className="text-slate-500">Platform wait</dt><dd>{info.wait}</dd>
              </dl>
              <div aria-live="polite">
              {t && t !== 'busy' && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" data-testid={`conn-result-${c.kind}`}>
                  <ul className="grid gap-1">{t.checks.map((x) => <li key={x.text} className={x.ok ? 'text-emerald-700' : 'text-amber-800'}>{x.ok ? '✓' : '!'} {x.text}</li>)}</ul>
                  {t.note && <p className="mt-1 text-xs text-slate-500">{t.note}</p>}
                </div>
              )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
