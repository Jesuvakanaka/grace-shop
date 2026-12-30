'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { send } from '@/components/websites-ui';
import { money } from '@/lib/plans/bill';
import type { Price, Want } from '@/lib/plans/bills';
import type { OwnerPlans } from '@/lib/plans/stages';
import { MONTHS, rank, TIERS, type Months, type Tier } from '@/lib/plans/tiers';
import { dayText } from '@/lib/plans/words';
import { TestNote } from '../Bills';

const look = (on: boolean) => `min-h-14 rounded-xl border px-3 py-2 text-left text-sm ${on ? 'border-brand-olive bg-brand-olive-50 font-semibold text-brand-olive-700' : 'border-slate-300 text-slate-800'}`;
const OFF: Record<Months, string> = { 1: '', 3: '5% less', 6: '10% less', 12: '15% less' };
const n = (x: number) => x.toLocaleString('en');

export function Pay({ bigger }: { bigger: string | null }) {
  const { user } = useAuth();
  const router = useRouter();
  const [plans, setPlans] = useState<OwnerPlans | null>(null);
  const [chosen, setChosen] = useState<Record<string, Tier | null>>({});
  const [months, setMonths] = useState<Months>(1);
  const [answer, setAnswer] = useState<{ key: string; price: Price } | null>(null);
  const [error, setError] = useState('');
  const [other, setOther] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const owner = user?.role === 'OWNER';
  const tierNow = (p: OwnerPlans, service: string): Tier | null => TIERS.find((t) => t.name === p.use.websites[service]?.tier)?.tier ?? null;

  const load = useCallback(async () => {
    const r = await send<OwnerPlans>('/api/business/plan');
    if (!r.ok) return setError(r.data.error || 'Could not load your plan. Try again.');
    setError('');
    setPlans(r.data);
    if (!bigger) setChosen(Object.fromEntries(r.data.websites.map((w) => [w.service, w.plan.trial ? null : tierNow(r.data, w.service)])));
  }, [bigger]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (owner) load();
  }, [owner, load]);

  const picked = Object.entries(chosen).flatMap(([service, tier]) => (tier ? [{ service, tier }] : []));
  const want: Want | null = !picked.length ? null : bigger ? { kind: 'bigger', ...picked[0] } : { kind: 'period', months, websites: picked };
  const key = JSON.stringify(want);
  // Only the answer to what is chosen now: an old price never stands next to a new choice, not even for a moment.
  const price = answer?.key === key ? answer.price : null;
  useEffect(() => {
    const turn = ++asked.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the old mistake must not stay next to a new choice
    setError(''); setOther(null);
    if (key === 'null') return;
    void send<Price & { number?: string }>('/api/business/bills', 'POST', { action: 'price', want: JSON.parse(key) }).then((r) => {
      if (turn !== asked.current) return;
      if (r.ok) setAnswer({ key, price: r.data }); else setError(r.data.error || 'Could not work out the price. Try again.');
    });
  }, [key]);

  const make = async () => {
    if (!price || !want) return;
    setBusy(true);
    const r = await send<{ number: string }>('/api/business/bills', 'POST', { action: 'make', want, cents: price.cents });
    if (r.ok) return router.push(`/settings/your-plan/bills/${r.data.number}`);
    setBusy(false);
    setError(r.data.error || 'Could not make the bill. Try again.');
    setOther(r.data.number ?? null);
  };

  if (!user) return null;
  const sites = (plans?.websites ?? []).filter((w) => !bigger || w.service === bigger);
  return (
    <div className="mx-auto max-w-md flex flex-col gap-4 p-4 lg:p-6">
      <Link href="/settings/your-plan" className="link-btn self-start">‹ Your plan</Link>
      <h1 className="text-xl font-bold text-slate-900 lg:text-2xl">{bigger ? 'A bigger plan now' : 'Pay for my website'}</h1>
      {!owner ? <p className="text-sm text-slate-600">Only the owner can see this.</p> : (
        <>
          {plans?.billing?.test && <TestNote />}
          {!plans && (error ? <><LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage><button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button></> : <p role="status" className="text-sm text-slate-600">Loading…</p>)}
          {plans && bigger && <p className="m-0 text-sm text-slate-700">You pay only the difference, for the days you have paid already. The bigger plan starts when the money has arrived.</p>}
          {plans && sites.map((w) => {
            const has = tierNow(plans, w.service), tiers = bigger ? TIERS.filter((t) => has && rank(t.tier) > rank(has)) : TIERS;
            return (
              <fieldset key={w.service} className="card m-0 min-w-0" data-testid={`pay-${w.service}`}>
                <legend className="sr-only">{w.name}: which plan?</legend>
                <h2 className="m-0 text-base font-semibold text-slate-900" aria-hidden="true">{w.name}</h2>
                <p className="m-0 mt-0.5 text-sm text-slate-600">{has && !w.plan.trial ? `You have the ${TIERS[rank(has)].name} plan.` : 'Choose a plan.'}</p>
                {tiers.length === 0 && <p className="m-0 mt-3 text-sm text-slate-800">There is no bigger plan.</p>}
                <div className="mt-3 flex flex-col gap-2">
                  {tiers.map((t) => (
                    <button key={t.tier} type="button" aria-pressed={chosen[w.service] === t.tier} className={look(chosen[w.service] === t.tier)} onClick={() => setChosen((c) => ({ ...c, [w.service]: t.tier }))} data-testid={`pay-${w.service}-${t.tier}`}>
                      <span className="flex justify-between gap-3"><span>{t.name}</span><span>${t.monthlyUsd} a month</span></span>
                      <span className="block text-xs font-normal text-slate-600">{n(t.limits.products)} products, {t.limits.people === 1 ? 'one person' : `${t.limits.people} people`} besides you</span>
                    </button>
                  ))}
                  {!bigger && plans.websites.length > 1 && <button type="button" aria-pressed={!chosen[w.service]} className={look(!chosen[w.service])} onClick={() => setChosen((c) => ({ ...c, [w.service]: null }))} data-testid={`pay-${w.service}-none`}>Not this website now</button>}
                </div>
              </fieldset>
            );
          })}
          {plans && !bigger && (
            <fieldset className="card m-0 min-w-0">
              <legend className="sr-only">For how long?</legend>
              <h2 className="m-0 text-base font-semibold text-slate-900" aria-hidden="true">For how long?</h2>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {MONTHS.map((m) => <button key={m} type="button" aria-pressed={months === m} className={look(months === m)} onClick={() => setMonths(m)} data-testid={`pay-months-${m}`}>{m === 1 ? '1 month' : `${m} months`}{OFF[m] && <span className="block text-xs font-normal text-slate-600">{OFF[m]}</span>}</button>)}
              </div>
            </fieldset>
          )}
          {plans && (
            <section className="card flex flex-col gap-3" aria-label="Your price" data-testid="pay-price">
              <h2 className="m-0 text-base font-semibold text-slate-900">Your price</h2>
              <LiveMessage tone="done" className="sr-only">{price ? `Your price is ${money(price.cents)}.` : ''}</LiveMessage>
              {!want && <p className="m-0 text-sm text-slate-700">Choose a plan first.</p>}
              {want && !price && !error && <p className="m-0 text-sm text-slate-600">Working it out…</p>}
              {price && (
                <>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm text-slate-800">{price.lines.map((l) => <li key={l.text} className="flex justify-between gap-3"><span className="min-w-0">{l.text}</span><span className="shrink-0">{money(l.cents)}</span></li>)}</ul>
                  <p className="m-0 flex justify-between gap-3 border-t border-slate-200 pt-3 text-lg font-bold text-slate-900"><span>Together</span><span data-testid="pay-total">{money(price.cents)}</span></p>
                  {price.payBy && <p className="m-0 text-sm text-slate-700">This price is good until {dayText(price.payBy)}, because it counts days.</p>}
                </>
              )}
              <LiveMessage tone="error" className="text-sm text-rose-700" data-testid="pay-error">{error}{other && <> <Link className="link-btn" href={`/settings/your-plan/bills/${other}`}>See bill {other}</Link></>}</LiveMessage>
              <button type="button" className="btn btn-primary min-h-12 w-full" disabled={!price || busy} onClick={make} data-testid="pay-make">{busy ? 'Making your bill…' : price ? `Get my bill: ${money(price.cents)}` : 'Get my bill'}</button>
              <p className="m-0 text-xs text-slate-600">You pay for this period only. Nothing renews by itself, and you can cancel the bill before you pay.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
