'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useBrand } from '@/components/BrandProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { LoginBrand } from '@/components/ShopBrand';
import { Field, send } from '@/components/websites-ui';

const EMPTY = { name: '', password: '', code: '', reason: '' };

export function ComeIn() {
  const brand = useBrand();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = (key: keyof typeof EMPTY) => ({
    id: `come-${key}`, 'aria-labelledby': `come-${key}-label`, className: 'input min-h-12', value: form[key], 'aria-invalid': !!errors[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors({}); },
  });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await send('/api/auth/help', 'POST', form);
    if (r.ok) return window.location.replace('/products');
    setBusy(false);
    setErrors(r.data.fieldErrors ?? {});
    if (r.data.fieldErrors?.reason) document.getElementById('come-reason')?.focus();
    else setError(r.data.error || 'Could not sign in. Try again.');
  };
  return (
    <main className="flex min-h-screen items-center justify-center bg-brand-cream px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center"><LoginBrand /></div>
        <form onSubmit={save} noValidate className="card flex flex-col gap-4">
          <div>
            <h1 className="m-0 text-2xl text-slate-900">Vyra help</h1>
            <p className="mb-0 mt-2 text-sm text-slate-700">Only for people who work at Vyra, and only while the owner of {brand.name} allows it. The owner sees your name, your reason and what you change.</p>
          </div>
          <Field id="come-name" label="Your Vyra name"><input {...input('name')} type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></Field>
          <Field id="come-password" label="Password"><input {...input('password')} type="password" autoComplete="current-password" /></Field>
          <Field id="come-code" label="Code from your app" hint="6 numbers. Each code works once."><input {...input('code')} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} /></Field>
          <Field id="come-reason" label="Why you come in" error={errors.reason}><input {...input('reason')} type="text" autoComplete="off" maxLength={200} /></Field>
          <LiveMessage tone="error" className="text-sm text-rose-700">{error}</LiveMessage>
          <button type="submit" className="btn btn-primary min-h-12 w-full" disabled={busy} data-testid="come-in">{busy ? 'One moment…' : 'Come in'}</button>
          <Link href="/" className="link-btn flex min-h-11 items-center justify-center">I work in this shop</Link>
        </form>
      </div>
    </main>
  );
}
