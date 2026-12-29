'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useBrand } from '@/components/BrandProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { LoginBrand } from '@/components/ShopBrand';
import { Field, send } from '@/components/websites-ui';
import { TEAM_ROLES } from '@/lib/access';

type Invited = { fullName: string; role: string; username: string | null };

export function Join() {
  const brand = useBrand();
  const [token, setToken] = useState('');
  const [who, setWho] = useState<Invited | null>(null);
  const [gone, setGone] = useState('');
  const [offline, setOffline] = useState(false);
  const [form, setForm] = useState({ phone: '', username: '', password: '' });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const look = async (secret: string) => {
    setOffline(false);
    const r = await send<Invited>('/api/auth/join', 'POST', { token: secret });
    if (r.ok) setWho(r.data);
    else if (r.status === 404) setGone(r.data.error || 'This link does not work any more.');
    else setOffline(true);
  };
  useEffect(() => {
    const secret = window.location.hash.slice(1);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known only in the browser
    setToken(secret);
    look(secret);
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const r = await send<{ fieldErrors?: Record<string, string> }>('/api/auth/join', 'POST', { token, ...form });
    if (r.ok) return window.location.replace('/'); // the used link leaves the history
    setSaving(false);
    if (r.status === 404) { setWho(null); return setGone(r.data.error || 'This link does not work any more.'); }
    const found = r.data.fieldErrors ?? {};
    setErrors(found);
    const first = (['phone', 'username', 'password'] as const).find((k) => found[k]);
    if (first) document.getElementById(`join-${first}`)?.focus();
    else setError(r.data.error || 'Could not save. Try again.');
  };
  const input = (key: 'phone' | 'username' | 'password') => ({
    id: `join-${key}`, className: 'input min-h-12', value: form[key], 'aria-invalid': !!errors[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors((x) => ({ ...x, [key]: '' })); },
  });
  const can = TEAM_ROLES.find((t) => t.role === who?.role);

  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-cream px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center"><LoginBrand /></div>
        <div className="card flex flex-col gap-4">
          {gone ? (
            <div role="alert" data-testid="join-gone">
              <h1 className="m-0 text-2xl text-slate-900">This link does not work</h1>
              <p className="mb-0 mt-2 text-slate-700">It may be used already, or too old. Ask the shop to send you a new one.</p>
              <Link href="/" className="btn btn-secondary mt-4 min-h-12 w-full">I can sign in already</Link>
            </div>
          ) : offline ? (
            <div role="alert">
              <p className="m-0 text-slate-800">The page could not open. Check your internet and try again.</p>
              <button type="button" className="btn btn-primary mt-4 min-h-12 w-full" onClick={() => look(token)}>Try again</button>
            </div>
          ) : !who ? <p role="status" className="m-0 text-slate-600">Loading…</p> : (
            <>
              <div>
                <h1 className="m-0 text-2xl text-slate-900">Hello {who.fullName.split(' ')[0]}</h1>
                <p className="mb-0 mt-2 text-slate-700">{who.username ? <>Choose a new password for {brand.name}. You sign in as <strong className="break-all">{who.username}</strong>.</> : `${brand.name} invites you to help in the shop.`}</p>
                {!who.username && can && <p className="mb-0 mt-2 text-sm text-slate-600">What you can do: {can.can}</p>}
              </div>
              <form onSubmit={save} className="flex flex-col gap-4" noValidate>
                <Field id="join-phone" label="Your WhatsApp number" hint="The number this link was sent to" error={errors.phone}>
                  <input {...input('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="077 123 4567" />
                </Field>
                {!who.username && (
                  <Field id="join-username" label="Choose a sign-in name" hint="Short and easy, for example your first name" error={errors.username}>
                    <input {...input('username')} type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                  </Field>
                )}
                <Field id="join-password" label="Choose a password" hint="At least 12 letters, numbers or signs. A short sentence is easy to remember." error={errors.password}>
                  <input {...input('password')} type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" />
                </Field>
                <label className="-mt-2 flex min-h-11 items-center gap-2 text-sm text-slate-700"><input type="checkbox" className="h-5 w-5" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show the password</label>
                <LiveMessage tone="error" className="text-sm text-rose-700">{error}</LiveMessage>
                <button type="submit" className="btn btn-primary min-h-12 w-full" disabled={saving} data-testid="join-save">{saving ? 'One moment…' : who.username ? 'Save and sign in' : 'Start'}</button>
              </form>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
