'use client';

// ZP-1647: the second step at sign-in, for the person who is signed in. Only with several businesses.
// `must` (ZP-1628): an owner who cannot do anything else before it is on. `onDone`: it went on or off, and the person has seen what they need.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBrand } from '@/components/BrandProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { Field, send } from '@/components/websites-ui';

type State = { on: boolean; spare: number; required: boolean };
type Made = { secret: string; link: string; square: { size: number; path: string } };
type Doing = 'start' | 'scan' | 'codes' | 'off' | 'spare' | null;
const URL = '/api/auth/second-step';
const groups = (secret: string) => (secret.match(/.{4}/g) ?? []).join(' ');

export function SecondStep({ owner, must = false, onDone }: { owner: boolean; must?: boolean; onDone?: () => void }) {
  const brand = useBrand();
  const toast = useToast();
  const [state, setState] = useState<State | null>(null);
  const [doing, setDoing] = useState<Doing>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [form, setForm] = useState({ password: '', code: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');
  const title = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const r = await send<State>(URL);
    if (r.ok) { setState(r.data); setError(''); } else setError(r.data.error || 'Could not load this. Try again.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    load();
  }, [load]);
  const go = (next: Doing) => {
    setDoing(next); setForm({ password: '', code: '' }); setErrors({}); setError(''); setCopied('');
    requestAnimationFrame(() => { title.current?.focus({ preventScroll: true }); title.current?.parentElement?.scrollIntoView({ block: next ? 'start' : 'nearest' }); });
  };
  const act = async (action: string): Promise<(State & Made & { codes: string[] }) | null> => {
    setBusy(true);
    const r = await send<State & Made & { codes: string[] }>(URL, 'POST', { action, ...form });
    setBusy(false);
    if (r.ok) return r.data;
    const found = r.data.fieldErrors ?? {};
    setErrors(found);
    setError(Object.keys(found).length ? '' : r.data.error || 'Could not save. Try again.');
    if (found.password) document.getElementById('step-password')?.focus();
    else if (found.code) document.getElementById('step-code')?.focus();
    return null;
  };
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); setCopied(`${what} copied.`); } catch { setCopied('Copying is not possible here. Write it down.'); } };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (doing === 'start') { const r = await act('start'); if (r) { setMade(r); go('scan'); } }
    else if (doing === 'scan') { const r = await act('on'); if (r) { setMade(null); setState(r); setCodes(r.codes); go('codes'); } }
    else if (doing === 'spare') { const r = await act('spare'); if (r) { setState(r); setCodes(r.codes); go('codes'); } }
    else if (doing === 'off') { const r = await act('off'); if (r) { setState(r); go(null); toast.success(state?.required ? 'Now add your new phone' : 'The second step is off'); onDone?.(); } }
  };

  const input = (key: 'password' | 'code') => ({
    className: `${errors[key] ? 'input-error' : 'input'} min-h-12`, value: form[key], 'aria-invalid': !!errors[key], required: true,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors((x) => ({ ...x, [key]: '' })); },
  });
  const password = <Field id="step-password" label="Your password" error={errors.password}><input id="step-password" aria-labelledby="step-password-label" {...input('password')} type="password" autoComplete="current-password" /></Field>;
  const code = (hint: string) => <Field id="step-code" label="The 6 numbers in your app" hint={hint} error={errors.code}><input id="step-code" aria-labelledby="step-code-label" {...input('code')} inputMode="numeric" autoComplete="one-time-code" maxLength={14} /></Field>;
  const problem = <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>;
  const buttons = (label: string, back: Doing = null) => (
    <>
      {problem}
      <button type="submit" className="btn btn-primary min-h-12 w-full" disabled={busy} data-testid="step-submit">{busy ? 'One moment…' : label}</button>
      <button type="button" className="link-btn min-h-11" disabled={busy} onClick={() => { setMade(null); go(back); }}>Cancel</button>
    </>
  );
  const heading = (text: string) => <h2 ref={title} tabIndex={-1} className="m-0 text-base font-semibold text-slate-900 outline-none">{text}</h2>;
  const card = 'card flex scroll-mt-24 flex-col gap-3';

  if (!state) return <section className={card}>{heading('A second step at sign-in')}{error ? <>{problem}<button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button></> : <p role="status" className="m-0 text-sm text-slate-600">Loading…</p>}</section>;

  if (doing === 'codes') return (
    <section className={card} data-testid="step-codes">
      {heading('Write down your spare codes')}
      <p className="m-0 text-sm text-slate-700">If you lose your phone, one of these lets you in instead of the app. Each works once. You see them only now, so keep them on paper, away from your phone.</p>
      <ul className="m-0 grid list-none grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-center font-mono text-base text-slate-900">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <button type="button" className="btn btn-secondary min-h-12 w-full" onClick={() => copy(`${brand.name}: spare codes\n${codes.join('\n')}`, 'Codes')}>Copy them</button>
      <LiveMessage tone="done" className="text-sm text-slate-700">{copied}</LiveMessage>
      <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => { setCodes([]); go(null); onDone?.(); }} data-testid="step-codes-done">I have written them down</button>
    </section>
  );
  if (doing === 'start') return (
    <form className={card} onSubmit={submit} noValidate>
      {heading('Turn on the second step')}
      <p className="m-0 text-sm text-slate-700">You need a code app on your phone. Google Authenticator is free, and any other code app works too. Install it first, then type your password here.</p>
      {password}{buttons('Next')}
    </form>
  );
  if (doing === 'scan' && made) return (
    <form className={card} onSubmit={submit} noValidate data-testid="step-scan">
      {heading('Add this shop to your code app')}
      <div className="flex flex-col gap-3 lg:hidden">
        <a href={made.link} className="btn btn-secondary min-h-12 w-full">Open my code app</a>
        <p className="m-0 text-sm text-slate-700">Nothing opens? Copy the key below. In the app choose to add an account, then to type a key.</p>
      </div>
      <div className="hidden flex-col items-center gap-2 lg:flex">
        <p className="m-0 self-start text-sm text-slate-700">In the app on your phone choose to add an account, then point the camera at this square.</p>
        <svg viewBox={`0 0 ${made.square.size} ${made.square.size}`} className="h-52 w-52 rounded-lg border border-slate-200 bg-white" shapeRendering="crispEdges" role="img" aria-label="Square for your code app. The key below does the same."><path d={made.square.path} fill="#000" /></svg>
        <p className="m-0 self-start text-sm text-slate-700">Or type this key:</p>
      </div>
      <p className="m-0 select-all break-words rounded-lg bg-slate-50 p-3 text-center font-mono text-sm text-slate-900" data-testid="step-key">{groups(made.secret)}</p>
      <button type="button" className="link-btn min-h-11" onClick={() => copy(made.secret, 'Key')}>Copy the key</button>
      <LiveMessage tone="done" className="text-sm text-slate-700">{copied}</LiveMessage>
      {code('The app now shows 6 numbers for this shop. They change every 30 seconds.')}
      {buttons('Turn it on')}
    </form>
  );
  if (doing === 'spare') return <form className={card} onSubmit={submit} noValidate>{heading('New spare codes')}<p className="m-0 text-sm text-slate-700">You get 8 new codes. The old ones stop working.</p>{code('Or type one of your spare codes.')}{buttons('Get new codes')}</form>;
  if (doing === 'off') return <form className={card} onSubmit={submit} noValidate>{heading(state.required ? 'Use another phone' : 'Turn off the second step')}<p className="m-0 text-sm text-slate-700">{state.required ? 'First we let go of the phone you use now. Then you add the new one. Your shop stays closed for you until that is done.' : 'After this, your password alone opens the shop.'}</p>{password}{code('Or type one of your spare codes.')}{buttons(state.required ? 'Next' : 'Turn it off')}</form>;

  return (
    <section className={card} data-testid="second-step">
      <div className="flex items-center justify-between gap-3">{heading('A second step at sign-in')}<span className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${state.on ? 'bg-brand-olive-50 text-brand-olive-700' : 'bg-slate-100 text-slate-700'}`}>{state.on ? 'On' : must ? 'Needed' : 'Off'}</span></div>
      {state.on ? (
        <>
          <p className="m-0 text-sm text-slate-700">After your password you type a code from the app on your phone. Lost your phone? Use a spare code, or ask {owner ? 'Vyra' : 'the owner'} for a new link.</p>
          <p className={`m-0 text-sm ${state.spare <= 2 ? 'font-medium text-amber-800' : 'text-slate-700'}`}>{state.spare === 0 ? 'You have no spare codes left. Get new ones.' : `You have ${state.spare} spare ${state.spare === 1 ? 'code' : 'codes'} left.`}</p>
          <button type="button" className="btn btn-secondary min-h-12 w-full" onClick={() => go('spare')} data-testid="step-spare">New spare codes</button>
          <button type="button" className="link-btn min-h-11" onClick={() => go('off')} data-testid="step-off">{state.required ? 'Use another phone' : 'Turn it off'}</button>
        </>
      ) : (
        <>
          <p className="m-0 text-sm text-slate-700">After your password you also type 6 numbers from an app on your phone. Then somebody who finds out your password still cannot get in.</p>
          <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => go('start')} data-testid="step-start">Turn it on</button>
        </>
      )}
    </section>
  );
}
