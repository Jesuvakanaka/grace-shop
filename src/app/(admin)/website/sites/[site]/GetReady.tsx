'use client';

// ZP-1675: what is left before a private website opens to customers. Everything is kept, so the owner can stop and come back.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { AgreeTo } from '@/components/AgreeTo';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LiveMessage } from '@/components/LiveMessage';
import { send } from '@/components/websites-ui';
import type { Website } from '@/lib/business-context';
import type { Opening } from '@/lib/websites/opening';

const goTo = (id: string) => { const e = document.getElementById(id); e?.scrollIntoView({ block: 'center' }); e?.focus({ preventScroll: true }); };

/** Shown once, right after opening. */
export function JustOpened({ site }: { site: Website }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }, []);
  const address = `https://${site.host}`;
  return (
    <section className="card flex flex-col gap-3 border-brand-olive-200" data-testid="just-opened">
      <h2 ref={title} tabIndex={-1} className="m-0 text-lg font-semibold text-slate-900 outline-none">{site.name} is open</h2>
      <p className="m-0 break-words text-sm text-slate-700">Everybody can see it now at {site.host}. Tell your customers.</p>
      <a href={`https://wa.me/?text=${encodeURIComponent(`${site.name} is open online: ${address}`)}`} target="_blank" rel="noopener noreferrer" className="btn btn-primary min-h-12 w-full">Share on WhatsApp<span className="sr-only"> (opens in a new tab)</span></a>
      <a href={address} target="_blank" rel="noopener noreferrer" className="btn btn-secondary min-h-12 w-full">See it as a customer<span className="sr-only"> (opens in a new tab)</span></a>
    </section>
  );
}

export function GetReady({ site, url, onLook, onOpened }: { site: Website; url: string; onLook: () => void; onOpened: () => void }) {
  const { isTheOwner } = useAuth();
  const [o, setO] = useState<Opening | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    const r = await send<Opening>(`${url}/open`);
    if (r.ok) { setO(r.data); setError(''); } else setError(r.data.error || 'Could not load what is left.');
  }, [url]);
  useEffect(() => {
    // Again after every save, and when the owner comes back from WhatsApp or from the website.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    load();
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [load, site]);

  const act = async (body: object): Promise<boolean> => {
    setBusy(true);
    const r = await send<Opening>(`${url}/open`, 'POST', body);
    setBusy(false);
    if (r.ok) { setO(r.data); setError(''); } else { await load(); setError(r.data.error || 'Could not save. Try again.'); }
    return r.ok;
  };

  const message = `Test from ${site.name}. If you can read this, customers can reach you here.`;
  const steps: { key: string; done: boolean; title: string; body: ReactNode }[] = !o ? [] : [
    { key: 'number', done: o.numberTested, title: 'WhatsApp reaches you', body: !o.number
      ? <button type="button" className="link-btn min-h-11 text-left" onClick={() => goTo('site-whatsapp')}>Write your WhatsApp number</button>
      : <>
          <p className="m-0">Send a test message to {o.number}, then look for it on that phone.</p>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <a href={`https://wa.me/${o.number.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className="btn btn-secondary min-h-12">Send a test<span className="sr-only"> (opens WhatsApp)</span></a>
            <button type="button" className="btn btn-secondary min-h-12" disabled={busy} onClick={() => act({ action: 'arrived', number: o.number })} data-testid="ready-arrived">It arrived</button>
          </div>
        </> },
    { key: 'products', done: o.products > 0, title: o.products ? `${o.products} ${o.products === 1 ? 'product' : 'products'} on it` : 'Something to sell', body: <Link href={`/website/add?site=${encodeURIComponent(site.id)}`} className="link-btn inline-flex min-h-11 items-center">Add a product</Link> },
    { key: 'terms', done: o.terms, title: 'Paying and exchanges', body: <button type="button" className="link-btn min-h-11 text-left" onClick={() => goTo('site-terms')}>Write how customers pay, get their things and change them</button> },
    { key: 'seen', done: o.seen, title: 'You looked at it', body: <p className="m-0">Check the photos, prices and words, best on a phone.</p> },
    { key: 'plan', done: o.plan !== 'none', title: o.plan === 'paid' ? 'Your plan is paid' : o.plan === 'trial' ? 'Your 14 free days start when you open it' : 'It needs a plan', body: <Link href="/settings/your-plan" className="link-btn inline-flex min-h-11 items-center">See your plan and speak to Vyra</Link> },
    ...(o.agreement ? [{ key: 'agree', done: o.agreed, title: o.agreed ? 'You agreed to how it works' : 'How it works, and what it costs', body: <div className="mt-2"><AgreeTo agreement={o.agreement} busy={busy} what="go on" onAgree={() => act({ action: 'agree', version: o.agreement!.version, price: o.agreement!.price })} /></div> }] : []),
  ];
  const left = steps.filter((s) => !s.done).length;

  return (
    <section className="card flex flex-col gap-3 border-amber-200" aria-labelledby="ready-title" data-testid="get-ready">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 id="ready-title" className="m-0 text-lg font-semibold text-slate-900">Get it ready</h2><span className="badge badge-warning">Private</span></div>
      <p className="m-0 text-sm text-slate-700">Only you can see this website. Take your time: everything you do here is kept.</p>
      {o && (
        <ul className="m-0 flex list-none flex-col divide-y divide-slate-100 p-0">
          {steps.map((s) => (
            <li key={s.key} className="flex gap-3 py-3" data-testid={`ready-${s.key}`} data-done={s.done}>
              <span aria-hidden className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${s.done ? 'border-brand-olive bg-brand-olive text-white' : 'border-slate-300'}`}>{s.done ? '✓' : ''}</span>
              <div className="min-w-0 flex-1 text-sm text-slate-700"><p className="m-0 text-base font-medium text-slate-900">{s.title}<span className="sr-only">{s.done ? ': done' : ': still to do'}</span></p>{!s.done && s.body}</div>
            </li>
          ))}
        </ul>
      )}
      <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
      <button type="button" className={`btn ${o && !left ? 'btn-secondary' : 'btn-primary'} min-h-12 w-full`} onClick={onLook} data-testid="ready-look">Look at it privately</button>
      {o && (isTheOwner
        ? <button type="button" className="btn btn-primary min-h-12 w-full" disabled={busy || left > 0} onClick={() => setAsking(true)} data-testid="ready-open">Open it to customers</button>
        : <p className="m-0 text-sm text-slate-600">When everything is ready, the owner opens it.</p>)}
      {o && isTheOwner && left > 0 && <p className="m-0 text-center text-sm text-slate-600">{left === 1 ? 'One thing is left.' : `${left} things are left.`}</p>}
      <ConfirmDialog open={asking} title={`Open ${site.name}?`} confirmText="Open it" onCancel={() => setAsking(false)}
        message={`Everybody can then see it at ${site.host}.${o?.plan === 'trial' ? ' Your 14 free days start today. It is the one free trial for your business.' : ''}`}
        onConfirm={async () => { setAsking(false); if (await act({ action: 'open' })) onOpened(); }} />
    </section>
  );
}
