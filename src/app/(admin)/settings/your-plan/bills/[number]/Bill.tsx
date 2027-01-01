'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { Field, focusField, send } from '@/components/websites-ui';
import { money, type Billing } from '@/lib/plans/bill';
import type { OwnerPlans } from '@/lib/plans/stages';
import { dayText } from '@/lib/plans/words';
import { BILL_WORDS, TestNote } from '../../Bills';

export function Bill({ number }: { number: string }) {
  const { user } = useAuth();
  const toast = useToast();
  const [billing, setBilling] = useState<Billing | null | undefined>();
  const [contact, setContact] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');
  const [wrong, setWrong] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const owner = user?.role === 'OWNER';

  const load = useCallback(async () => {
    const r = await send<OwnerPlans>('/api/business/plan');
    if (r.ok) { setBilling(r.data.billing); setContact(r.data.contact); setError(''); } else setError(r.data.error || 'Could not load the bill. Try again.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (owner) load();
  }, [owner, load]);

  const act = async (body: object, done: string): Promise<boolean> => {
    setBusy(true);
    const r = await send<Billing>('/api/business/bills', 'POST', { number, ...body });
    setBusy(false);
    setAsking(false);
    if (r.ok) { setBilling(r.data); setError(''); setWrong(''); toast.success(done); return true; }
    if (r.data.fieldErrors?.reference) { setWrong(r.data.fieldErrors.reference); focusField('bill-reference'); } else setError(r.data.error || 'Could not save. Try again.');
    return false;
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success('Copied'); } catch { toast.error('Could not copy. Press and hold the number instead.'); }
  };

  if (!user) return null;
  const b = billing?.bills.find((x) => x.number === number), receipt = b?.state === 'paid' || b?.state === 'returned', waits = b?.state === 'open' || b?.state === 'said';
  const credits = b?.lines.some((l) => / AI credits$/.test(l.text));
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 lg:p-6">
      <Link href="/settings/your-plan" className="link-btn no-print">‹ Your plan</Link>
      {!owner ? <p className="text-sm text-slate-600">Only the owner can see this.</p> : (
        <>
          <LiveMessage tone="error" className="no-print rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
          {!b && (error ? <button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button> : <p role="status" className="text-sm text-slate-600">{billing === undefined ? 'Loading…' : 'This bill was not found.'}</p>)}
          {b && (
            <>
              <section className="card flex flex-col gap-4" aria-label={receipt ? 'Receipt' : 'Bill'} data-testid="bill">
                {b.test && <TestNote />}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h1 className="m-0 text-xl font-bold text-slate-900">{receipt ? 'Receipt' : 'Bill'}</h1>
                    <p className="m-0 mt-0.5 text-sm text-slate-700">{b.number}</p>
                    <p className="m-0 text-sm text-slate-700">{dayText(b.day)}</p>
                  </div>
                  <span className={`badge text-center ${BILL_WORDS[b.state].look}`} data-testid="bill-state">{BILL_WORDS[b.state].title}</span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm text-slate-800">
                  <div><p className="m-0 text-xs text-slate-600">From</p><p className="m-0 break-words"><strong>{b.seller.name}</strong><br />{b.seller.address}</p></div>
                  <div><p className="m-0 text-xs text-slate-600">For</p><p className="m-0 break-words"><strong>{b.buyer}</strong></p></div>
                </div>
                <ul className="m-0 flex list-none flex-col gap-2 border-t border-slate-200 p-0 pt-3 text-sm text-slate-800">{b.lines.map((l) => <li key={l.text} className="flex justify-between gap-3"><span className="min-w-0">{l.text}</span><span className="shrink-0">{money(l.cents)}</span></li>)}</ul>
                <p className="m-0 flex justify-between gap-3 border-t border-slate-200 pt-3 text-lg font-bold text-slate-900"><span>{receipt ? 'Paid' : 'To pay'}</span><span data-testid="bill-total">US{money(b.cents)}</span></p>
                {b.terms.length > 0 && (
                  <ul className="m-0 flex list-none flex-col gap-1 border-t border-slate-200 p-0 pt-3 text-xs text-slate-700" data-testid="bill-terms">
                    {b.terms.map((t) => <li key={t.about}>{t.about === 'studio' ? 'AI photos' : 'Website'}: under the words you were shown (version {t.version}){t.agreed ? `, agreed by ${t.agreed.by} on ${dayText(t.agreed.on)}.` : '. You agree to them when the website opens.'}</li>)}
                  </ul>
                )}
                {b.paid && <p className="m-0 text-sm text-slate-800" data-testid="bill-paid">Received on {dayText(b.paid.day)}, {b.paid.to}. Payment number {b.paid.reference}.</p>}
                {b.returnedOn && <p className="m-0 text-sm text-slate-800">The money went back on {dayText(b.returnedOn)}, so this no longer counts.</p>}
                {b.state === 'late' && <p className="m-0 text-sm text-slate-800">This price counted days and was good until {dayText(b.payBy!)}. Please get a new bill. If you paid in time, speak to Vyra.</p>}
              </section>

              {waits && (
                <section className="card no-print flex flex-col gap-3" aria-label="How to pay" data-testid="bill-how">
                  <h2 className="m-0 text-base font-semibold text-slate-900">1. Pay {money(b.cents)}</h2>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0">
                    {b.payTo.map((a) => (
                      <li key={a.id} className="rounded-xl border border-slate-200 p-3 text-sm text-slate-800">
                        <span className="block font-semibold text-slate-900">{a.name}</span>
                        <span className="flex items-center justify-between gap-3"><span className="min-w-0 break-words text-base">{a.to}</span><button type="button" className="link-btn min-h-11 shrink-0" onClick={() => copy(a.to)}>Copy<span className="sr-only"> the number for {a.name}</span></button></span>
                        <span className="block">In the name of {a.holder}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="m-0 text-sm text-slate-800">Pay exactly this amount, and write <strong className="whitespace-nowrap">{b.number}</strong> as the reason.{b.payBy ? ` Pay by ${dayText(b.payBy)}, because the price counts days.` : ''}</p>
                  <h2 className="m-0 border-t border-slate-200 pt-3 text-base font-semibold text-slate-900">2. Tell us</h2>
                  {b.state === 'said' && <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="bill-said">Thank you. Somebody at Vyra looks for your money. When it is there, {credits ? 'your credits are added' : 'your plan starts'} and this page becomes your receipt.</p>}
                  <form noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void act({ action: 'said', reference }, 'Sent').then((ok) => { if (ok) setReference(''); }); }}>
                    <Field id="bill-reference" label={b.state === 'said' ? 'Wrote the wrong number? Send it again.' : 'The number in your payment message'} hint="For example MP261230.1405.A12345" error={wrong}>
                      <input id="bill-reference" aria-labelledby="bill-reference-label" className="input min-h-12" autoComplete="off" autoCapitalize="characters" maxLength={60} value={reference} aria-invalid={!!wrong} onChange={(e) => { setReference(e.target.value); setWrong(''); }} />
                    </Field>
                    <button type="submit" className={`btn ${b.state === 'said' ? 'btn-secondary' : 'btn-primary'} min-h-12 w-full`} disabled={busy} data-testid="bill-tell">{busy ? 'Sending…' : 'I have paid'}</button>
                  </form>
                  {contact && <a className="link-btn self-start" href={`https://wa.me/${contact}?text=${encodeURIComponent(`Hello Vyra, this is about bill ${b.number}. `)}`} target="_blank" rel="noopener">Ask Vyra on WhatsApp<span className="sr-only"> (opens in a new tab)</span></a>}
                </section>
              )}
              {b.state === 'open' && (asking ? (
                <div className="card no-print flex flex-col gap-3" role="group" aria-label="Cancel this bill?">
                  <p className="m-0 text-sm text-slate-800"><strong>Cancel this bill?</strong> Only if you have not paid it. You can get a new one at any time.</p>
                  <div className="grid grid-cols-2 gap-2"><button type="button" className="btn btn-secondary min-h-12" onClick={() => setAsking(false)} disabled={busy} autoFocus>No, keep it</button><button type="button" className="btn btn-danger min-h-12" onClick={() => act({ action: 'cancel' }, 'Bill cancelled')} disabled={busy} data-testid="bill-cancel-yes">Yes, cancel it</button></div>
                </div>
              ) : <button type="button" className="link-btn no-print" onClick={() => setAsking(true)} data-testid="bill-cancel">Cancel this bill</button>)}
              <button type="button" className="btn btn-secondary no-print min-h-12 w-full" onClick={() => window.print()}>Print or save as PDF</button>
            </>
          )}
        </>
      )}
    </div>
  );
}
