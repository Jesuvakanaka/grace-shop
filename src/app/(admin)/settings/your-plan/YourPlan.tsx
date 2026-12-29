'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { send } from '@/components/websites-ui';
import { canKeep, STUDIO, type OwnerPlans } from '@/lib/plans/stages';
import { planWords, stopWords, type PlanWords } from '@/lib/plans/words';

const TONE: Record<PlanWords['tone'], string> = { good: 'badge-success', soon: 'bg-amber-100 text-amber-900', bad: 'bg-rose-100 text-rose-800' };

function VyraButton({ contact, about, primary }: { contact: string | null; about: string; primary?: boolean }) {
  if (!contact) return <p className="m-0 text-sm font-medium text-slate-700">To pay or ask a question, speak to your contact at Vyra.</p>;
  return (
    <a href={`https://wa.me/${contact}?text=${encodeURIComponent(`Hello Vyra, this is about ${about}. `)}`} target="_blank" rel="noopener" className={`btn ${primary ? 'btn-primary' : 'btn-secondary'} min-h-12 w-full`}>
      Message Vyra on WhatsApp<span className="sr-only"> (opens in a new tab)</span>
    </a>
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
            const words = planWords(w.plan, plans.today);
            return (
              <section key={w.service} className="card flex flex-col items-start gap-3" data-testid={`plan-${w.service}`} aria-label={w.name}>
                <div>
                  <h2 className="m-0 text-base font-semibold text-slate-900">{w.name}</h2>
                  <p className="m-0 break-all text-sm text-slate-600">{w.host}</p>
                </div>
                <span className={`badge ${TONE[words.tone]}`} data-testid="plan-title">{words.title}</span>
                <p className="m-0 text-sm text-slate-800" data-testid="plan-text">{words.text}</p>
                {words.needsPayment && <VyraButton contact={plans.contact} about={`the plan for ${w.name}`} primary />}
                {w.plan.stoppedOn
                  ? canKeep(w.plan, plans.today) && <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => act(w.service, 'keep', `${w.name} stays online`)} disabled={saving} data-testid={`plan-keep-${w.service}`}>{words.title === 'Offline' ? 'Put it back online' : 'Keep it online'}</button>
                  : words.title !== 'Offline' && stopping(w.service, w.name, `${stopWords(w.plan, plans.today)} Your products, stock and sales stay${several ? ', and your other website does not change' : ''}. Stopping costs nothing.`, 'Stop this website', `${w.name} will stop`)}
              </section>
            );
          })}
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
          {plans && !plans.websites.some((w) => planWords(w.plan, plans.today).needsPayment) && <VyraButton contact={plans.contact} about="my plan" />}
          <div className="text-sm text-slate-600">Leaving? Take a copy of everything first. It is free. <Link href="/settings/your-data" className="link-btn">Download your data</Link></div>
        </>
      )}
    </div>
  );
}
