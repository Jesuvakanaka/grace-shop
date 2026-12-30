'use client';

// ZP-975: add a product from a phone and put it on the chosen websites, in one screen.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { addsProducts } from '@/lib/access';
import { OwnersOnly, Picture, priceLabel, send } from '@/components/websites-ui';
import type { AddedProduct, AddProductChoices } from '@/lib/websites/add-product';
import { priceFromText } from '@/lib/websites/validate';
import { ProductForm, type Form } from './ProductForm';

export function AddProduct({ from }: { from: string | null }) {
  const { user, loading: authLoading } = useAuth();
  const mayAdd = addsProducts(user?.role);
  const prepares = user?.role === 'CREATOR';
  const [choices, setChoices] = useState<AddProductChoices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ product: AddedProduct; form: Form; noWebsite: boolean } | null>(null);

  const load = useCallback(async () => {
    const r = await send<AddProductChoices>('/api/website/add-product');
    setError(r.ok ? null : r.data.error || 'Could not open this screen.');
    if (r.ok) setChoices(r.data);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    if (mayAdd) load();
  }, [mayAdd, load]);

  if (!authLoading && !mayAdd) return <OwnersOnly />;
  const site = choices?.websites.find((w) => w.id === from);
  return (
    <div className="max-w-2xl p-4 md:p-6">
      <Link href={prepares ? '/products' : site ? `/website/sites/${site.id}` : '/website/sites'} className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ {prepares ? 'Products' : site ? site.name : 'Your websites'}</Link>
      {error && (
        <div className="card text-rose-700" role="alert">
          {error} <button type="button" className="link-btn" onClick={load}>Try again</button>
        </div>
      )}
      {saved ? (
        <Done {...saved} onAnother={() => { setSaved(null); setChoices(null); load(); window.scrollTo(0, 0); }} />
      ) : choices ? (
        <ProductForm choices={choices} from={site?.id ?? null} onSaved={(product, form) => { setSaved({ product, form, noWebsite: !choices.websites.length }); window.scrollTo(0, 0); }} />
      ) : (
        !error && <p className="text-slate-500">Loading…</p>
      )}
    </div>
  );
}

/** A website that is still private shows nothing to customers yet. */
function savedOn(on: AddedProduct['shownOn']): string {
  const names = (open: boolean) => on.filter((w) => w.open === open).map((w) => w.name).join(' and ');
  return ['Saved.', names(true) && `Customers can see it now on ${names(true)}.`, names(false) && `It is on ${names(false)}. Customers see it when you open that website.`].filter(Boolean).join(' ');
}

export function Done({ product, form, edited = false, noWebsite = false, onAnother }: { noWebsite?: boolean; product: AddedProduct; form: Form; edited?: boolean; onAnother: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  const prepares = useAuth().user?.role === 'CREATOR';
  useEffect(() => { title.current?.focus(); }, []);
  const on = product.shownOn;
  return (
    <section className="card space-y-4" data-testid="add-done">
      <div className="flex items-center gap-4">
        <Picture imageKey={form.imageKeys[0]} size={88} alt="" />
        <div className="min-w-0">
          <h1 ref={title} tabIndex={-1} className="break-words text-xl font-bold text-slate-900 outline-none">{form.name.trim()}</h1>
          <p className="text-sm text-slate-600">{form.hidePrice || !form.price.trim() ? 'Price not shown' : priceLabel(priceFromText(form.price))} · {Number(form.quantity)} in stock</p>
          <p className="text-xs text-slate-500">Item number {product.itemNumber}</p>
        </div>
      </div>
      <p className="text-slate-900">{on.length ? savedOn(on) : prepares ? 'Saved. The owner or a manager can now put it on a website.' : noWebsite ? 'Saved. It is in your products.' : 'Saved. No website shows it yet. Change it here when you are ready, and choose a website.'}</p>
      <div className="space-y-3">
        {on.map((w) => (
          w.open ? <a key={w.id} href={w.url} target="_blank" rel="noopener" className="btn btn-secondary min-h-12 w-full">See it on {w.name}</a>
            : <Link key={w.id} href={`/website/sites/${w.id}`} className="btn btn-secondary min-h-12 w-full">Get {w.name} ready</Link>
        ))}
        {edited ? <Link href="/products" className="btn btn-primary min-h-12 w-full">Back to products</Link>
          : <button type="button" className="btn btn-primary min-h-12 w-full" onClick={onAnother} data-testid="add-another">Add another product</button>}
        {edited ? <button type="button" className="link-btn min-h-11 w-full text-sm text-slate-600" onClick={onAnother}>Change it again</button>
          : <Link href={`/website/products/${product.id}`} className="inline-flex min-h-11 w-full items-center justify-center text-sm text-slate-600 underline">Change this product</Link>}
      </div>
    </section>
  );
}
