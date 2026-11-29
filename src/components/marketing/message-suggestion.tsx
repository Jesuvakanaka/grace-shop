'use client';
// ZP-1128 (MM-12) step 4: start a message draft from a suggestion. Closed by default. It only makes a draft: you check
// the words, then approve as usual. The product list is a search (2 or more letters) or, before you type, the 8 newest.
import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { mk } from '@/components/marketing/api';
import { MESSAGE_CHANNEL_LABELS } from '@/lib/marketing/messages-ui';

const KINDS: [string, string][] = [
  ['CARE_TIP', 'Care tip, for people who bought it'],
  ['BACK_IN_STOCK', 'Back in stock, for people who asked about it'],
  ['BUY_AGAIN', 'Buy again, for people who bought it'],
];

export function MessageSuggestion() {
  const router = useRouter();
  const [kind, setKind] = useState('CARE_TIP');
  const [channelKind, setChannelKind] = useState('SMS');
  const [q, setQ] = useState('');
  const [products, setProducts] = useState<{ id: number; name: string }[]>([]);
  const [productId, setProductId] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const term = q.trim();
    const t = setTimeout(() => {
      mk<{ products: { id: number; name: string }[] }>(`/api/marketing/message-suggestions${term.length >= 2 ? `?q=${encodeURIComponent(term)}` : ''}`)
        .then((d) => { setProducts(d.products); setProductId((cur) => (d.products.some((p) => String(p.id) === cur) ? cur : String(d.products[0]?.id ?? ''))); })
        .catch(() => setProducts([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const make = async () => {
    setBusy(true); setWhy(null);
    try {
      const r = await mk<{ id: number }>('/api/marketing/message-suggestions', { method: 'POST', body: { kind, channelKind, productId: Number(productId) } });
      router.push(`/marketing/messages/${r.id}`);
    } catch (e) { setWhy(e instanceof Error ? e.message : 'Could not make the draft.'); setBusy(false); }
  };

  return (
    <details className="group" data-testid="message-suggestion">
      <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1" data-testid="message-suggestion-summary">
        <span aria-hidden="true" className="text-slate-600 transition-transform group-open:rotate-90">▸</span>
        <span className="font-medium">Start from a suggestion</span>
        <span className="text-sm text-slate-600">Care tip, back in stock or buy again: makes a draft for you to check</span>
      </summary>
      <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="sg-kind">What kind</label>
          <select id="sg-kind" className="select" value={kind} onChange={(e) => { setKind(e.target.value); setWhy(null); }} data-testid="suggestion-kind">
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sg-channel">How</label>
          <select id="sg-channel" className="select" value={channelKind} onChange={(e) => { setChannelKind(e.target.value); setWhy(null); }} data-testid="suggestion-channel">
            {Object.entries(MESSAGE_CHANNEL_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sg-find">Find the product</label>
          <input id="sg-find" className="input" type="search" placeholder="Type 2 or more letters" value={q} onChange={(e) => { setQ(e.target.value); setWhy(null); }} maxLength={80} data-testid="suggestion-find" />
        </div>
        <div>
          <label className="label" htmlFor="sg-product">Product{q.trim().length >= 2 ? '' : ' (newest first)'}</label>
          <select id="sg-product" className="select" value={productId} onChange={(e) => { setProductId(e.target.value); setWhy(null); }} disabled={products.length === 0} data-testid="suggestion-product">
            {products.length === 0 ? <option value="">No product found</option> : products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <button type="button" className="btn btn-primary min-h-11" onClick={make} disabled={busy || !productId} data-testid="suggestion-make">Make a draft</button>
          {why ? <p className="text-sm text-red-800" role="alert" data-testid="suggestion-why">{why}</p> : <p className="text-xs text-slate-600">Nothing is sent. Only people who said yes to offers can get it, after you approve.</p>}
        </div>
      </div>
    </details>
  );
}
