'use client';

// ZP-1666: the business's Studio credits on the "Add with AI" screens. Nothing shows on a single-shop server.
import { useCallback, useEffect, useState } from 'react';
import { AskForCredits } from '@/components/AskForCredits';
import { LiveMessage } from '@/components/LiveMessage';
import { useAuth } from '@/components/AuthProvider';
import { useToast } from '@/components/Toast';
import { send } from '@/components/websites-ui';
import { LISTING_CREDITS, PHOTO_CREDITS, quote, type StudioBalance } from '@/lib/studio/prices';

/** The balance; null on a single-shop server, undefined until it is known. `changed`: read it again when this changes. */
export function useStudio(changed: unknown): [StudioBalance | null | undefined, (b: StudioBalance) => void] {
  const [balance, setBalance] = useState<StudioBalance | null | undefined>();
  const load = useCallback(async () => {
    const r = await send<{ balance: StudioBalance | null }>('/api/studio/credits');
    if (r.ok) setBalance(r.data.balance);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    load();
  }, [load, changed]);
  return [balance, setBalance];
}

const n = (credits: number) => `${credits.toLocaleString('en')} ${credits === 1 ? 'credit' : 'credits'}`;

const WORDS: Record<StudioBalance['recent'][number]['kind'], [string, string]> = {
  FUND: ['Added', '+'], HOLD: ['Set aside', ''], CHARGE: ['Used', '−'], RELEASE: ['Given back', ''], FREE_REDO: ['Free correction', ''], REVERSAL: ['Charge undone', '+'], REFUND: ['Paid back in money', '−'],
};
const PART: Record<string, string> = { listing: 'description', 'photo-0': 'photo 1', 'photo-1': 'photo 2', 'photo-2': 'photo 3' };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Harare' });

export function StudioCredits({ balance: b, onChange }: { balance: StudioBalance; onChange: (b: StudioBalance) => void }) {
  const toast = useToast();
  const { isTheOwner } = useAuth();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(b.monthlyLimit === null ? '' : String(b.monthlyLimit));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const text = limit.trim();
    if (text && !/^\d{1,7}$/.test(text)) return setError('Enter a whole number, or leave it empty for no limit.');
    setSaving(true);
    const r = await send<{ balance: StudioBalance }>('/api/studio/credits', 'PATCH', { monthlyLimit: text ? Number(text) : null });
    setSaving(false);
    if (!r.ok) return setError(r.data.error || 'Could not save. Try again.');
    setError('');
    onChange(r.data.balance);
    toast.success('Saved');
  };

  return (
    <section className="card mb-4 p-4" aria-label="AI credits" data-testid="studio-credits">
      {b.sample && <p className="m-0 mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">This is a test copy. The photos and words made here are samples, and nothing is really paid.</p>}
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>
          <span className="block font-semibold" data-testid="studio-available">You have {n(b.available)}</span>
          <span className="block text-sm text-slate-600">{b.held > 0 ? `${n(b.held)} set aside for work that is not finished. ` : ''}{n(b.usedThisMonth)} used this month{b.monthlyLimit !== null ? ` of your limit of ${b.monthlyLimit.toLocaleString('en')}` : ''}.</span>
        </span>
        <span className="shrink-0 text-sm text-slate-500">{open ? 'Hide' : 'More'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-4 border-t border-slate-200 pt-3 text-sm">
          <p className="m-0 text-slate-700">A description uses {LISTING_CREDITS} credits and a photo {PHOTO_CREDITS}. You pay only for what is made. You can always add products yourself, without credits.</p>
          {isTheOwner && !b.agreement && <div className="pt-3"><AskForCredits balance={b} onChange={onChange} /></div>}
          {isTheOwner && <div>
            <label className="label" htmlFor="studio-limit">Most credits to use in a month (optional)</label>
            <div className="flex gap-2">
              <input id="studio-limit" className="input min-h-12 min-w-0 flex-1" inputMode="numeric" placeholder="No limit" value={limit} aria-invalid={!!error} onChange={(e) => { setLimit(e.target.value); setError(''); }} />
              <button type="button" className="btn btn-secondary min-h-12" onClick={save} disabled={saving} data-testid="studio-limit-save">{saving ? 'Saving…' : 'Save'}</button>
            </div>
            <LiveMessage tone="error" className="mt-1 text-xs text-rose-700">{error}</LiveMessage>
          </div>}
          <div>
            <h3 className="m-0 text-sm font-semibold">Latest</h3>
            {b.recent.length === 0 ? <p className="m-0 mt-1 text-slate-500">Nothing yet.</p> : (
              <ul className="m-0 mt-1 list-none divide-y divide-slate-100 p-0" data-testid="studio-recent">
                {b.recent.map((r) => (
                  <li key={r.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">{WORDS[r.kind][0]}{r.unit ? `: ${PART[r.unit] ?? r.unit}` : ''}<span className="block text-xs text-slate-500">{day.format(new Date(r.at))}{r.draftId ? ` · product ${r.draftId}` : ''}</span></span>
                    <span className="shrink-0 font-medium">{WORDS[r.kind][1]}{r.credits}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** The price of one product, before the owner agrees to it. */
export function StudioQuote({ balance: b, imageMode }: { balance: StudioBalance; imageMode: 'AI' | 'OWN' }) {
  const price = quote(imageMode);
  const short = b.available < price;
  return (
    <p className={`m-0 rounded-lg px-3 py-2 text-sm ${short ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-700'}`} data-testid="studio-quote">
      <strong>This uses {price} credits:</strong> {imageMode === 'AI' ? 'a description and 3 photos' : 'a description'}.{' '}
      {short ? `You have ${b.available}. The product is saved and waits until you add credits.` : `You will have ${(b.available - price).toLocaleString('en')} left. What cannot be made is given back.`}
    </p>
  );
}
