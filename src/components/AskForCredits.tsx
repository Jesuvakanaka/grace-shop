'use client';

// ZP-1666, ZP-1675: the owner asks for AI credits. Asking adds nothing and takes no money: somebody at Vyra checks the money first.
import Link from 'next/link';
import { useState } from 'react';
import { LiveMessage } from '@/components/LiveMessage';
import { send } from '@/components/websites-ui';
import { ASK_MAX, ASK_STEP, quote, usdOf, type StudioBalance } from '@/lib/studio/prices';

const CHOICES = [500, 1000, 2000];
const count = (credits: number) => `${credits.toLocaleString('en')} credits`;
const usd = (credits: number) => '$' + usdOf(credits).toLocaleString('en', { minimumFractionDigits: usdOf(credits) % 1 ? 2 : 0 });
const look = (on: boolean) => `min-h-14 rounded-xl border px-2 py-2 text-sm ${on ? 'border-brand-olive bg-brand-olive-50 font-semibold text-brand-olive-700' : 'border-slate-200 text-slate-700'}`;

export function AskForCredits({ balance: b, onChange }: { balance: StudioBalance; onChange: (b: StudioBalance) => void }) {
  const [credits, setCredits] = useState(CHOICES[1]);
  const [other, setOther] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wanted = other === null ? credits : Number(other);

  const act = async (body: object) => {
    setBusy(true);
    setError('');
    const r = await send<{ balance: StudioBalance }>('/api/studio/credits', 'POST', body);
    setBusy(false);
    if (r.ok) { setOther(null); return onChange(r.data.balance); }
    setError(r.data.error || 'Could not send. Try again.');
    document.getElementById('ask-credits')?.focus();
  };

  if (b.request) {
    const text = `Hello Vyra, I asked for ${count(b.request.credits)} for AI photos, ${usd(b.request.credits)}. How do I pay?`;
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="ask-open">
        <p className="m-0"><strong>You asked for {count(b.request.credits)}: {usd(b.request.credits)}.</strong> Pay Vyra. When the money has arrived, the credits are added here. Nothing is charged by itself.</p>
        {b.request.bill ? <Link className="btn btn-primary min-h-12" href={`/settings/your-plan/bills/${b.request.bill}`} data-testid="ask-bill">See the bill and how to pay</Link> : b.contact
          ? <a className="btn btn-primary min-h-12" href={`https://wa.me/${b.contact}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener">Ask how to pay on WhatsApp<span className="sr-only"> (opens in a new tab)</span></a>
          : <p className="m-0 font-medium">To pay, speak to your contact at Vyra.</p>}
        {!b.request.saidPaid && <button type="button" className="link-btn min-h-11 self-start" disabled={busy} onClick={() => act({ action: 'take-back' })} data-testid="ask-back">I do not want them any more</button>}
        <LiveMessage tone="error" className="text-xs text-rose-700">{error}</LiveMessage>
      </div>
    );
  }
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); act({ action: 'ask', credits: wanted }); }} data-testid="ask">
      <fieldset className="m-0 border-0 p-0">
        <legend className="label">Get more credits</legend>
        <div className="grid grid-cols-2 gap-2">
          {CHOICES.map((c) => (
            <button key={c} type="button" aria-pressed={other === null && credits === c} onClick={() => { setCredits(c); setOther(null); setError(''); }} data-testid={`ask-${c}`} className={look(other === null && credits === c)}>
              {count(c)}<span className="block text-xs font-normal text-slate-600">{usd(c)}, about {Math.floor(c / quote('AI'))} products</span>
            </button>
          ))}
          <button type="button" aria-pressed={other !== null} onClick={() => setOther(other ?? '')} data-testid="ask-other" className={look(other !== null)}>Another number</button>
        </div>
      </fieldset>
      {other !== null && (
        <div className="mt-3">
          <label className="label" htmlFor="ask-credits">How many credits? In hundreds, {ASK_STEP} to {ASK_MAX.toLocaleString('en')}.</label>
          <input id="ask-credits" className="input min-h-12 w-full" inputMode="numeric" maxLength={6} value={other} aria-invalid={!!error} onChange={(e) => { setOther(e.target.value.replace(/\D/g, '')); setError(''); }} />
        </div>
      )}
      <LiveMessage tone="error" className="mt-1 text-xs text-rose-700">{error}</LiveMessage>
      <button className="btn btn-primary mt-3 min-h-12 w-full" disabled={busy} data-testid="ask-go">{busy ? 'Sending…' : wanted > 0 ? `Ask for ${count(wanted)}, ${usd(wanted)}` : 'Ask for credits'}</button>
      <p className="m-0 mt-2 text-xs text-slate-600">This only asks. You pay Vyra yourself, and nothing is charged by itself.</p>
    </form>
  );
}
