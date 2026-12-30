'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { Field, send } from '@/components/websites-ui';
import { changeWords, HOUR_WORDS, HOURS, type HelpAccess, type HelpState } from '@/lib/support/words';

const URL = '/api/business/help';
const moment = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' });
const at = (iso: string) => moment.format(new Date(iso));

export function HelpFromVyra() {
  const { user } = useAuth();
  const toast = useToast();
  const [state, setState] = useState<HelpState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = user?.role === 'OWNER';

  const load = useCallback(async () => {
    const r = await send<HelpState>(URL);
    if (r.ok) { setState(r.data); setError(''); } else setError(r.data.error || 'Could not load this. Try again.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (owner) load();
  }, [owner, load]);

  /** The errors of the form, or null when it is saved. */
  const act = async (body: Record<string, unknown>, done: string): Promise<Record<string, string> | null> => {
    setBusy(true);
    const r = await send<HelpState>(URL, 'POST', body);
    setBusy(false);
    if (!r.ok) {
      setError(r.data.fieldErrors ? '' : r.data.error || 'Could not save. Try again.');
      return r.data.fieldErrors ?? {};
    }
    setError('');
    setState(r.data);
    toast.success(done);
    return null;
  };

  if (!user) return null;
  const open = state?.list.find((a) => a.open) ?? null;
  const before = state?.list.filter((a) => !a.open) ?? [];
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 lg:p-6">
      <h1 className="text-xl font-bold text-slate-900 lg:text-2xl">Help from Vyra</h1>
      {!owner ? <p className="text-sm text-slate-600">Only the owner can see this.</p> : (
        <>
          <p className="text-sm text-slate-600">Nobody at Vyra can sign in to your shop unless you allow it here. You choose for how long, and you see who came and what they changed.</p>
          <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
          {!state && (error ? <button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button> : <p role="status" className="text-sm text-slate-600">Loading…</p>)}
          {open && (
            <section className="card flex flex-col gap-3 border-amber-300" data-testid="help-open">
              <h2 className="m-0 text-base font-semibold text-slate-900">Your shop is open for Vyra</h2>
              <p className="m-0 text-sm text-slate-700">Until {at(open.until)}. {open.mayChange ? 'They may look, and change products and websites.' : 'They may only look.'}</p>
              <p className="m-0 break-words text-sm text-slate-700">You asked: {open.reason}</p>
              <Visits access={open} empty="Nobody has come yet." />
              <button type="button" className="btn btn-primary min-h-12 w-full" disabled={busy} onClick={() => act({ action: 'end' }, 'Closed for Vyra')} data-testid="help-end">End it now</button>
            </section>
          )}
          {state && !open && <Allow busy={busy} onAllow={(d) => act({ action: 'open', ...d }, 'Open for Vyra')} />}
          {before.length > 0 && (
            <section aria-label="Before" className="flex flex-col gap-3">
              <h2 className="m-0 text-base font-semibold text-slate-900">Before</h2>
              {before.map((a) => (
                <div key={a.id} className="flex flex-col gap-1 border-b border-slate-200 pb-3" data-testid={`help-before-${a.id}`}>
                  <p className="m-0 break-words text-sm font-medium text-slate-900">{a.reason}</p>
                  <p className="m-0 text-sm text-slate-600">{at(a.from)} to {at(a.until)}. {a.mayChange ? 'Look and change' : 'Only look'}</p>
                  <Visits access={a} empty="Nobody came." />
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Visits({ access, empty }: { access: HelpAccess; empty: string }) {
  if (!access.visits.length) return <p className="m-0 text-sm text-slate-600">{empty}</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {access.visits.map((v) => (
        <li key={v.id} className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
          <p className="m-0 break-words"><strong>{v.fullName}</strong> came {at(v.at)}</p>
          <p className="m-0 break-words text-slate-600">{v.reason}</p>
          {v.changes.length ? <ul className="m-0 mt-1 list-disc pl-5">{v.changes.map((c) => <li key={c.id}>{changeWords(c.path)}, {at(c.at)}</li>)}</ul> : <p className="m-0 mt-1 text-slate-600">Changed nothing.</p>}
        </li>
      ))}
    </ul>
  );
}

function Allow({ busy, onAllow }: { busy: boolean; onAllow: (d: { reason: string; hours: number; mayChange: boolean; password: string }) => Promise<Record<string, string> | null> }) {
  const [form, setForm] = useState({ reason: '', hours: 1 as number, mayChange: false, password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<typeof form>) => { setForm((f) => ({ ...f, ...patch })); setErrors({}); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = (await onAllow(form)) ?? {};
    setErrors(found);
    const wrong = (['reason', 'hours', 'password'] as const).find((k) => found[k]);
    if (wrong) document.getElementById(`help-${wrong}`)?.focus();
  };
  return (
    <form onSubmit={save} noValidate className="card flex flex-col gap-4" aria-label="Let Vyra look">
      <h2 className="m-0 text-base font-semibold text-slate-900">Let Vyra look</h2>
      <p className="m-0 text-sm text-slate-700">They see your products, stock, prices, costs and website settings. They never see your customers, sales, cash, reviews, team or passwords.</p>
      <Field id="help-reason" label="What do you need help with?" error={errors.reason}><input id="help-reason" aria-labelledby="help-reason-label" className="input min-h-12" value={form.reason} maxLength={200} autoComplete="off" placeholder="For example: my price does not show" aria-invalid={!!errors.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1.5 text-sm font-medium text-slate-700">For how long?</legend>
        <div className="grid grid-cols-3 gap-2">
          {HOURS.map((h) => <button key={h} id={h === HOURS[0] ? 'help-hours' : undefined} type="button" aria-pressed={form.hours === h} className={`btn min-h-11 px-2 text-sm ${form.hours === h ? 'btn-primary' : 'btn-secondary'}`} onClick={() => set({ hours: h })} data-testid={`help-hours-${h}`}>{HOUR_WORDS[h]}</button>)}
        </div>
        <LiveMessage tone="error" className="mt-1 text-xs text-rose-700">{errors.hours}</LiveMessage>
      </fieldset>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={form.mayChange} onChange={(e) => set({ mayChange: e.target.checked })} data-testid="help-may-change" />
        <span><span className="block font-medium text-slate-900">They may change things too</span><span className="block text-sm text-slate-600">Products, prices, stock and website settings, also your WhatsApp number on a website. Leave this empty if looking is enough.</span></span>
      </label>
      <Field id="help-password" label="Your password" hint="So that nobody else can do this on your phone" error={errors.password}><input id="help-password" aria-labelledby="help-password-label" type="password" className="input min-h-12" autoComplete="current-password" value={form.password} aria-invalid={!!errors.password} onChange={(e) => set({ password: e.target.value })} /></Field>
      <button type="submit" className="btn btn-primary min-h-12 w-full" disabled={busy} data-testid="help-allow">{busy ? 'One moment…' : 'Allow'}</button>
    </form>
  );
}
