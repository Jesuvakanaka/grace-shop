'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Bills } from './Bills';
import { Messages } from './Messages';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { send } from '@/components/websites-ui';
import { canKeep, STUDIO, type OwnerPlans } from '@/lib/plans/stages';
import { fullness, MOST_OFF, TIERS, type Use } from '@/lib/plans/tiers';
import { dayText, planWords, privateWords, stopWords, type PlanWords } from '@/lib/plans/words';

const TONE: Record<PlanWords['tone'], string> = { good: 'badge-success', soon: 'bg-amber-100 text-amber-900', bad: 'bg-rose-100 text-rose-800' };

function VyraButton({ contact, about, primary }: { contact: string | null; about: string; primary?: boolean }) {
  if (!contact) return <p className="m-0 text-sm font-medium text-slate-700">To pay or ask a question, speak to your contact at Vyra.</p>;
  return (
    <a href={`https://wa.me/${contact}?text=${encodeURIComponent(`Hello Vyra, this is about ${about}. `)}`} target="_blank" rel="noopener" className={`btn ${primary ? 'btn-primary' : 'btn-secondary'} min-h-12 w-full`}>
      Message Vyra on WhatsApp<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

const BAR = { fine: 'bg-brand-olive', filling: 'bg-amber-500', almost: 'bg-amber-600', full: 'bg-rose-600' };
/** `counts`: being full is normal here, for example one helper of one. */
function Gauge({ label, use, unit = '', full, counts }: { label: string; use: Use; unit?: string; full: string; counts?: boolean }) {
  const state = fullness(use), n = (x: number) => x.toLocaleString('en');
  return (
    <div className="flex w-full flex-col gap-1">
      <p className="m-0 flex justify-between gap-3 text-sm text-slate-800"><span>{label}</span><span className="shrink-0">{n(use.used)} of {n(use.limit)}{unit}</span></p>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden="true"><div className={`h-full rounded-full ${counts ? BAR.fine : BAR[state]}`} style={{ width: `${Math.min(100, (use.used / use.limit) * 100)}%` }} /></div>
      {state === 'full' ? <p className="m-0 text-sm text-slate-700">{counts ? '' : 'Full. '}{full}</p> : state !== 'fine' && !counts && <p className="m-0 text-sm text-slate-700">{state === 'almost' ? 'Almost full.' : 'Filling up.'}</p>}
    </div>
  );
}

function Compare() {
  const n = (x: number) => x.toLocaleString('en');
  return (
    <details className="card" data-testid="plan-compare">
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold text-slate-900">What each plan includes</summary>
      <div className="flex flex-col gap-4 pt-2">
        {TIERS.map((t) => (
          <div key={t.tier} className="border-t border-slate-200 pt-3">
            <h3 className="m-0 text-base font-semibold text-slate-900">{t.name}: ${t.monthlyUsd} a month</h3>
            <p className="m-0 mt-1 text-sm text-slate-700">{n(t.limits.products)} products, {t.limits.people === 1 ? 'one person' : `${t.limits.people} people`} besides you, {t.limits.storageGb} GB of photos and videos, about {n(t.limits.visits)} visits a month. {t.limits.designs.includes('immersive') ? 'Every design.' : 'Technology and Classic designs.'}</p>
          </div>
        ))}
        <p className="m-0 border-t border-slate-200 pt-3 text-sm text-slate-600">The price is for each website. Pay 3, 6 or 12 months at once for 5%, 10% or 15% less. A second website of the same business costs 20% less. Together it is never more than {MOST_OFF}% less. Domain names, set-up help and AI photos are paid separately.</p>
      </div>
    </details>
  );
}

export function YourPlan() {
  const { user } = useAuth();
  const toast = useToast();
  const [plans, setPlans] = useState<OwnerPlans | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const owner = user?.role === 'OWNER';

  const load = useCallback(async () => {
    const r = await send<OwnerPlans>('/api/business/plan');
    if (r.ok) { setPlans(r.data); setError(''); } else setError(r.data.error || 'Could not load your plan. Try again.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (owner) load();
  }, [owner, load]);

  const act = async (service: string, action: 'stop' | 'keep', done: string) => {
    setSaving(true);
    const r = await send<OwnerPlans>('/api/business/plan', 'POST', { service, action });
    setSaving(false);
    if (!r.ok) return setError(r.data.error || 'Could not save. Try again.');
    setError('');
    setAsking(null);
    setPlans(r.data);
    toast.success(done);
  };

  if (!user) return null;
  const several = (plans?.websites.length ?? 0) > 1;
  const stopping = (service: string, name: string, text: string, stopLabel: string, done: string) =>
    asking === service ? (
      <div className="flex w-full flex-col gap-3 rounded-xl border border-slate-200 bg-brand-cream-50 p-3" role="group" aria-label={`${stopLabel}?`}>
        <p className="m-0 text-sm text-slate-800"><strong>{stopLabel}?</strong> {text}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" className="btn btn-secondary min-h-12" onClick={() => setAsking(null)} disabled={saving} autoFocus>No, keep it</button>
          <button type="button" className="btn btn-danger min-h-12" onClick={() => act(service, 'stop', done)} disabled={saving} data-testid={`plan-stop-yes-${service}`}>{saving ? 'Saving…' : 'Yes, stop it'}</button>
        </div>
      </div>
    ) : (
      <button type="button" className="link-btn" onClick={() => setAsking(service)} data-testid={`plan-stop-${service}`}>{stopLabel}<span className="sr-only">{stopLabel.includes(name) ? '' : `: ${name}`}</span></button>
    );

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 lg:p-6">
      <h1 className="text-xl font-bold text-slate-900 lg:text-2xl">Your plan</h1>
      {!owner ? <p className="text-sm text-slate-600">Only the owner can see this.</p> : (
        <>
          <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
          {!plans && (error ? <button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button> : <p role="status" className="text-sm text-slate-600">Loading…</p>)}
          {plans?.websites.map((w) => {
            const words = w.open ? planWords(w.plan, plans.today) : privateWords(w.plan, plans.today, w.waiting), mine = plans.use.websites[w.service];
            return (
              <section key={w.service} className="card flex flex-col items-start gap-3" data-testid={`plan-${w.service}`} aria-label={w.name}>
                <div>
                  <h2 className="m-0 text-base font-semibold text-slate-900">{w.name}</h2>
                  <p className="m-0 break-all text-sm text-slate-600">{w.host}</p>
                </div>
                <span className={`badge ${TONE[words.tone]}`} data-testid="plan-title">{words.title}</span>
                <p className="m-0 text-sm text-slate-800" data-testid="plan-text">{words.text}</p>
                {mine && (mine.tier || mine.products) && (
                  <div className="flex w-full flex-col gap-2 border-t border-slate-200 pt-3" data-testid="plan-tier">
                    {mine.tier && <p className="m-0 text-sm text-slate-800"><strong>{mine.tier} plan</strong>{mine.next ? `. From ${dayText(mine.next.from)}: ${mine.next.tier}.` : ''}</p>}
                    {mine.products && <Gauge label="Products on show" use={mine.products} full="You can still save products. To show another one, take one off first or ask Vyra for a bigger plan." />}
                    {mine.visits && <Gauge label="Visits this month" use={mine.visits} full="Your website stays open and nothing extra is charged. Vyra will talk to you about it." />}
                    {!mine.designOk && <p className="m-0 text-sm text-slate-800">Your website keeps its design. If you change to another, you cannot go back to this one on your plan.</p>}
                  </div>
                )}
                {plans.billing && mine?.tier && mine.tier !== TIERS.at(-1)!.name && !w.plan.trial && w.plan.paidUntil && (w.waiting || (w.open && words.title === 'Online')) && <Link href={`/settings/your-plan/pay?bigger=${encodeURIComponent(w.service)}`} className="link-btn" data-testid={`plan-bigger-${w.service}`}>Get a bigger plan now<span className="sr-only">: {w.name}</span></Link>}
                {words.needsPayment && (plans.billing ? <Link href="/settings/your-plan/pay" className="btn btn-primary min-h-12 w-full">Pay<span className="sr-only"> for {w.name}</span></Link> : <VyraButton contact={plans.contact} about={`the plan for ${w.name}`} primary />)}
                {w.plan.stoppedOn
                  ? canKeep(w.plan, plans.today) && <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => act(w.service, 'keep', `${w.name} stays online`)} disabled={saving} data-testid={`plan-keep-${w.service}`}>{words.title === 'Offline' ? 'Put it back online' : 'Keep it online'}</button>
                  : words.title !== 'Offline' && w.open && stopping(w.service, w.name, `${stopWords(w.plan, plans.today)} Your products, stock and sales stay${several ? ', and your other website does not change' : ''}. Stopping costs nothing.`, 'Stop this website', `${w.name} will stop`)}
              </section>
            );
          })}
          {plans?.billing && plans.websites.length > 0 && <Bills billing={plans.billing} />}
          {plans && <Messages messages={plans.messages} phone={plans.phone} contact={plans.contact} email={plans.email} optionalOff={plans.optionalOff} />}
          {plans && (plans.use.people || plans.use.storageGb) && (
            <section className="card flex flex-col gap-3" data-testid="plan-use" aria-label="What you use">
              <div>
                <h2 className="m-0 text-base font-semibold text-slate-900">What you use</h2>
                {several && <p className="m-0 mt-0.5 text-sm text-slate-600">Your websites together.</p>}
              </div>
              {plans.use.people && <Gauge label="People besides you" use={plans.use.people} full="Everybody you have stays. To add somebody, remove one first or ask Vyra for a bigger plan." counts />}
              {plans.use.storageGb && <Gauge label="Photos and videos" use={plans.use.storageGb} unit=" GB" full="Your photos stay. Vyra will talk to you about it." />}
            </section>
          )}
          {plans && plans.websites.length > 0 && <Compare />}
          {plans && (
            <section className="card flex flex-col items-start gap-3" data-testid="plan-studio" aria-label="AI photos">
              <h2 className="m-0 text-base font-semibold text-slate-900">AI photos</h2>
              <span className={`badge ${plans.studioOff ? 'badge-neutral' : 'badge-success'}`}>{plans.studioOff ? 'Off' : 'On'}</span>
              <p className="m-0 text-sm text-slate-800">{plans.studioOff ? 'No new photos or descriptions are made. Your credits and finished photos are kept.' : 'You pay with credits, only for what is made. There is no monthly charge.'}</p>
              {plans.studioOff
                ? <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => act(STUDIO, 'keep', 'AI photos are on')} disabled={saving} data-testid="plan-keep-studio">Turn AI photos on</button>
                : stopping(STUDIO, 'AI photos', 'Nothing new is made until you turn them on again. Your credits, finished photos and websites stay.', 'Turn off AI photos', 'AI photos are off')}
            </section>
          )}
          {plans && (plans.billing || !plans.websites.some((w) => planWords(w.plan, plans.today).needsPayment)) && <VyraButton contact={plans.contact} about="my plan" />}
          <div className="text-sm text-slate-600">Leaving? Take a copy of everything first. It is free. <Link href="/settings/your-data" className="link-btn">Download your data</Link></div>
        </>
      )}
    </div>
  );
}
