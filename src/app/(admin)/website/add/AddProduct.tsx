'use client';

// ZP-975: add a product from a phone and put it on the chosen websites, in one screen.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { LiveMessage } from '@/components/LiveMessage';
import { Field, OwnersOnly, Picture, priceLabel, send, UploadButton } from '@/components/websites-ui';
import { CATEGORY_NAME_MAX, GALLERY_MAX_IMAGES, PUBLIC_DESCRIPTION_MAX, PUBLIC_NAME_MAX, SHORT_TEXT_MAX } from '@/lib/website/labels';
import type { AddedProduct, AddProductChoices } from '@/lib/websites/add-product';
import { checkNewProduct, countFromText, ITEM_NUMBER_MAX, priceFromText } from '@/lib/websites/validate';

const NEW = 'new';
const EMPTY = { name: '', imageKeys: [] as string[], price: '', hidePrice: false, quantity: '', category: '', newCategory: '', websiteIds: [] as string[], description: '', sizes: '', cost: '', itemNumber: '' };
type Form = typeof EMPTY;
/** In the order they are on the screen: the first wrong one is brought into view. */
const FIELDS = { imageKeys: 'add-photos', name: 'add-name', priceUsd: 'add-price', quantity: 'add-quantity', categoryId: 'add-category', newCategory: 'add-new-category', websiteIds: 'add-websites', description: 'add-description', sizes: 'add-sizes', costUsd: 'add-cost', itemNumber: 'add-item-number' } as const;
const MORE = ['description', 'sizes', 'costUsd', 'itemNumber'];

// Phones often close the page while the camera is open, so what was typed is kept until it is saved.
const DRAFT = 'vyra.add-product';
function readDraft(): Form | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT) ?? 'null');
    return d && Array.isArray(d.imageKeys) && Array.isArray(d.websiteIds) ? { ...EMPTY, ...d } : null;
  } catch {
    return null;
  }
}
function keepDraft(form: Form | null) {
  try {
    if (form) sessionStorage.setItem(DRAFT, JSON.stringify(form));
    else sessionStorage.removeItem(DRAFT);
  } catch { /* private browsing: nothing is kept */ }
}

export function AddProduct({ from }: { from: string | null }) {
  const { isOwner, loading: authLoading } = useAuth();
  const [choices, setChoices] = useState<AddProductChoices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ product: AddedProduct; form: Form } | null>(null);

  const load = useCallback(async () => {
    const r = await send<AddProductChoices>('/api/website/add-product');
    setError(r.ok ? null : r.data.error || 'Could not open this screen.');
    if (r.ok) setChoices(r.data);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    if (isOwner) load();
  }, [isOwner, load]);

  if (!authLoading && !isOwner) return <OwnersOnly />;
  const site = choices?.websites.find((w) => w.id === from);
  return (
    <div className="max-w-2xl p-4 md:p-6">
      <Link href={site ? `/website/sites/${site.id}` : '/website/sites'} className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ {site ? site.name : 'Your websites'}</Link>
      {error && (
        <div className="card text-rose-700" role="alert">
          {error} <button type="button" className="link-btn" onClick={load}>Try again</button>
        </div>
      )}
      {saved ? (
        <Done {...saved} onAnother={() => { setSaved(null); setChoices(null); load(); window.scrollTo(0, 0); }} />
      ) : choices ? (
        <AddForm choices={choices} from={site?.id ?? null} onSaved={(product, form) => { setSaved({ product, form }); window.scrollTo(0, 0); }} />
      ) : (
        !error && <p className="text-slate-500">Loading…</p>
      )}
    </div>
  );
}

function AddForm({ choices, from, onSaved }: { choices: AddProductChoices; from: string | null; onSaved: (p: AddedProduct, form: Form) => void }) {
  const { websites, categories } = choices;
  const [start] = useState<Form>(() => ({ ...EMPTY, websiteIds: from ? [from] : websites.length === 1 ? [websites[0].id] : [], category: categories.length ? '' : NEW }));
  const [draft] = useState(readDraft);
  const [form, setForm] = useState<Form>(() => (draft ? { ...draft, websiteIds: draft.websiteIds.filter((id) => websites.some((w) => w.id === id)), category: draft.category === NEW || categories.some((c) => String(c.id) === draft.category) ? draft.category : start.category } : start));
  const [restored, setRestored] = useState(!!draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(!!(form.description || form.sizes || form.cost || form.itemNumber));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const change = (next: (f: Form) => Form, ...fields: string[]) => {
    setForm((f) => { const n = next(f); keepDraft(n); return n; });
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !fields.includes(k))));
    setProblem(null);
  };
  const set = (patch: Partial<Form>, ...fields: string[]) => change((f) => ({ ...f, ...patch }), ...fields);

  const showErrors = (all: Record<string, string>) => {
    setErrors(all);
    if (MORE.some((k) => all[k])) setMore(true);
    const first = (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).find((k) => all[k]);
    requestAnimationFrame(() => {
      const el = document.getElementById(first ? FIELDS[first] : 'add-save');
      if (first) el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'center' });
    });
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || uploading) return;
    const isNew = form.category === NEW;
    const check = checkNewProduct({
      name: form.name, imageKeys: form.imageKeys, hidePrice: form.hidePrice, websiteIds: form.websiteIds, description: form.description, sizes: form.sizes, itemNumber: form.itemNumber,
      priceUsd: form.hidePrice && !form.price.trim() ? null : (priceFromText(form.price) ?? 0),
      quantity: countFromText(form.quantity),
      costUsd: form.cost.trim() ? (priceFromText(form.cost) ?? -1) : null,
      categoryId: isNew || !form.category ? null : Number(form.category), newCategory: isNew ? form.newCategory : '',
    });
    if (!check.ok) return showErrors(isNew && check.errors.categoryId ? { ...check.errors, categoryId: '', newCategory: 'Type a name for the new category.' } : check.errors);
    setSaving(true);
    setProblem(null);
    const r = await send<{ product: AddedProduct }>('/api/website/add-product', 'POST', check.value);
    setSaving(false);
    if (!r.ok) {
      setProblem(r.status === 0 ? 'No connection. What you typed is kept. Check your internet and press the button again.' : r.data.error || 'Could not save. Try again.');
      showErrors(r.data.fieldErrors ?? {});
      return;
    }
    keepDraft(null);
    onSaved(r.data.product, form);
  };

  const chosen = websites.filter((w) => form.websiteIds.includes(w.id));
  const fashion = (chosen.length ? chosen : websites).some((w) => w.sells === 'fashion');
  const button = !chosen.length ? 'Save, show it later' : chosen.length === 1 ? `Save and show on ${chosen[0].name}` : `Save and show on ${chosen.length} websites`;

  return (
    <form onSubmit={save} noValidate className="space-y-5" data-testid="add-form">
      <div>
        <h1 className="text-2xl font-bold">Add a product</h1>
        {restored && (
          <p className="mt-1 text-sm text-slate-600">
            This is what you had started.{' '}
            <button type="button" className="link-btn" onClick={() => { keepDraft(null); setForm(start); setErrors({}); setRestored(false); }}>Start again</button>
          </p>
        )}
      </div>

      <section className="card space-y-4" aria-label="Product">
        <div id="add-photos" tabIndex={-1}>
          <p className="text-sm font-medium text-slate-700">Photos</p>
          <p className="text-xs text-slate-500">The first photo is the main one. Tall photos on a plain background look best.</p>
          {form.imageKeys.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-3" data-testid="add-photo-list">
              {form.imageKeys.map((key, i) => (
                <li key={key} className="w-24 text-center">
                  <Picture imageKey={key} size={96} alt={`Photo ${i + 1}`} />
                  {i === 0 ? <span className="flex min-h-11 items-center justify-center text-xs font-semibold text-brand-olive-700">Main photo</span>
                    : <button type="button" className="link-btn min-h-11 text-xs" aria-label={`Make photo ${i + 1} the main photo`} onClick={() => change((f) => ({ ...f, imageKeys: [key, ...f.imageKeys.filter((k) => k !== key)] }))}>Make main</button>}
                  <button type="button" className="link-btn min-h-11 text-xs" aria-label={`Remove photo ${i + 1}`} onClick={() => change((f) => ({ ...f, imageKeys: f.imageKeys.filter((k) => k !== key) }))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2">
            {form.imageKeys.length < GALLERY_MAX_IMAGES && (
              <UploadButton
                label={form.imageKeys.length ? 'Add more photos' : 'Take or choose photos'}
                testId="add-photo-file"
                multiple
                wide
                onBusy={setUploading}
                onError={(m) => setErrors((e) => ({ ...e, imageKeys: m }))}
                onDone={(key) => change((f) => (f.imageKeys.includes(key) || f.imageKeys.length >= GALLERY_MAX_IMAGES ? f : { ...f, imageKeys: [...f.imageKeys, key] }), 'imageKeys')}
              />
            )}
          </div>
          <LiveMessage tone="error" className="mt-1 text-xs text-rose-700" data-testid="error-add-photos">{errors.imageKeys}</LiveMessage>
        </div>

        <Field id="add-name" label="Name" error={errors.name}>
          <input id="add-name" aria-labelledby="add-name-label" className={errors.name ? 'input-error' : 'input'} maxLength={PUBLIC_NAME_MAX} placeholder={fashion ? 'For example: Blue wrap dress' : 'For example: Wireless earphones'} value={form.name} aria-invalid={!!errors.name} onChange={(e) => set({ name: e.target.value }, 'name')} />
        </Field>
        <Field id="add-price" label={`Selling price (US$)${form.hidePrice ? ', optional' : ''}`} error={errors.priceUsd}>
          <input id="add-price" aria-labelledby="add-price-label" inputMode="decimal" className={errors.priceUsd ? 'input-error' : 'input'} placeholder="0.00" value={form.price} aria-invalid={!!errors.priceUsd} onChange={(e) => set({ price: e.target.value }, 'priceUsd')} />
        </Field>
        <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700">
          <input type="checkbox" className="h-5 w-5" checked={form.hidePrice} onChange={(e) => set({ hidePrice: e.target.checked }, 'priceUsd')} data-testid="add-hide-price" />
          Hide the price. Customers ask for it on WhatsApp.
        </label>
        <Field id="add-quantity" label="How many do you have?" error={errors.quantity}>
          <input id="add-quantity" aria-labelledby="add-quantity-label" inputMode="numeric" className={errors.quantity ? 'input-error' : 'input'} placeholder="0" value={form.quantity} aria-invalid={!!errors.quantity} onChange={(e) => set({ quantity: e.target.value }, 'quantity')} />
        </Field>
        <Field id="add-category" label="Category" hint="Customers use it to find the product." error={errors.categoryId}>
          <select id="add-category" aria-labelledby="add-category-label" className={errors.categoryId ? 'input-error' : 'input'} value={form.category} aria-invalid={!!errors.categoryId} onChange={(e) => set({ category: e.target.value }, 'categoryId', 'newCategory')}>
            <option value="">Choose…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value={NEW}>+ New category</option>
          </select>
        </Field>
        {form.category === NEW && (
          <Field id="add-new-category" label="Name of the new category" error={errors.newCategory}>
            <input id="add-new-category" aria-labelledby="add-new-category-label" className={errors.newCategory ? 'input-error' : 'input'} maxLength={CATEGORY_NAME_MAX} placeholder={fashion ? 'For example: Dresses' : 'For example: Earphones'} value={form.newCategory} aria-invalid={!!errors.newCategory} onChange={(e) => set({ newCategory: e.target.value }, 'newCategory')} />
          </Field>
        )}
      </section>

      <section className="card" aria-label="Where to show it">
        <fieldset id="add-websites" tabIndex={-1}>
          <legend className="text-sm font-medium text-slate-700">{websites.length > 1 ? 'Which websites show it?' : 'Show it on your website?'}</legend>
          {websites.map((w) => (
            <label key={w.id} className="flex min-h-12 items-center gap-3 font-medium text-slate-900">
              <input type="checkbox" className="h-5 w-5" checked={form.websiteIds.includes(w.id)} onChange={(e) => { const on = e.target.checked; change((f) => ({ ...f, websiteIds: on ? [...f.websiteIds, w.id] : f.websiteIds.filter((id) => id !== w.id) }), 'websiteIds', 'categoryId'); }} data-testid={`add-site-${w.id}`} />
              <span className="min-w-0 break-words">{w.name}</span>
            </label>
          ))}
        </fieldset>
        {websites.length > 1 && <p className="text-xs text-slate-500">You can give each website its own name, price and photos later.</p>}
        <LiveMessage tone="error" className="mt-1 text-xs text-rose-700">{errors.websiteIds}</LiveMessage>
      </section>

      <section className="card" aria-label="More details">
        <button type="button" className="tap flex w-full items-center justify-between text-left font-medium text-slate-900" aria-expanded={more} aria-controls="add-more" onClick={() => setMore(!more)} data-testid="add-more-toggle">
          <span>More details <span className="font-normal text-slate-500">(optional)</span></span>
          <span aria-hidden>{more ? '−' : '+'}</span>
        </button>
        <div id="add-more" className="mt-3 space-y-4" hidden={!more}>
          <Field id="add-description" label="Description" error={errors.description}>
            <textarea id="add-description" aria-labelledby="add-description-label" rows={4} className={errors.description ? 'input-error' : 'input'} maxLength={PUBLIC_DESCRIPTION_MAX} placeholder={fashion ? 'Fabric, fit and colours' : 'What it does, and what is in the box'} value={form.description} aria-invalid={!!errors.description} onChange={(e) => set({ description: e.target.value }, 'description')} />
          </Field>
          {fashion && (
            <Field id="add-sizes" label="Sizes" error={errors.sizes}>
              <input id="add-sizes" aria-labelledby="add-sizes-label" className={errors.sizes ? 'input-error' : 'input'} maxLength={SHORT_TEXT_MAX} placeholder="For example: S, M, L" value={form.sizes} aria-invalid={!!errors.sizes} onChange={(e) => set({ sizes: e.target.value }, 'sizes')} />
            </Field>
          )}
          <Field id="add-cost" label="What one cost you (US$)" hint="Only you see this. It is used to work out your profit." error={errors.costUsd}>
            <input id="add-cost" aria-labelledby="add-cost-label" inputMode="decimal" className={errors.costUsd ? 'input-error' : 'input'} placeholder="0.00" value={form.cost} aria-invalid={!!errors.costUsd} onChange={(e) => set({ cost: e.target.value }, 'costUsd')} />
          </Field>
          <Field id="add-item-number" label="Your item number" hint="Leave it empty and we will give it one." error={errors.itemNumber}>
            <input id="add-item-number" aria-labelledby="add-item-number-label" className={errors.itemNumber ? 'input-error' : 'input'} maxLength={ITEM_NUMBER_MAX} value={form.itemNumber} aria-invalid={!!errors.itemNumber} onChange={(e) => set({ itemNumber: e.target.value }, 'itemNumber')} />
          </Field>
        </div>
      </section>

      <LiveMessage tone="error" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" data-testid="add-problem">{problem}</LiveMessage>
      <button id="add-save" type="submit" className="btn btn-primary min-h-12 w-full" disabled={saving || uploading} data-testid="add-save">
        <span className="min-w-0 break-words">{saving ? 'Saving…' : uploading ? 'Waiting for the photos…' : button}</span>
      </button>
    </form>
  );
}

function Done({ product, form, onAnother }: { product: AddedProduct; form: Form; onAnother: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const on = product.shownOn;
  return (
    <section className="card space-y-4" data-testid="add-done">
      <div className="flex items-center gap-4">
        <Picture imageKey={form.imageKeys[0]} size={88} alt="" />
        <div className="min-w-0">
          <h1 ref={title} tabIndex={-1} className="break-words text-xl font-bold text-slate-900 outline-none">{form.name.trim()}</h1>
          <p className="text-sm text-slate-600">{form.hidePrice ? 'Ask for the price' : priceLabel(priceFromText(form.price))} · {Number(form.quantity)} in stock</p>
          <p className="text-xs text-slate-500">Item number {product.itemNumber}</p>
        </div>
      </div>
      <p className="text-slate-900">{on.length ? `Saved. Customers can see it now on ${on.map((w) => w.name).join(' and ')}.` : 'Saved. No website shows it yet. You can switch it on from the website’s page when you are ready.'}</p>
      <div className="space-y-3">
        {on.map((w) => (
          <a key={w.id} href={w.url} target="_blank" rel="noopener" className="btn btn-secondary min-h-12 w-full">See it on {w.name}</a>
        ))}
        <button type="button" className="btn btn-primary min-h-12 w-full" onClick={onAnother} data-testid="add-another">Add another product</button>
        {/* A website with its own prices is changed on its own page: Products would change only the shop's price. */}
        <Link href={on.length && !on[0].wholeCatalogue ? `/website/sites/${on[0].id}?product=${product.id}` : `/products?edit=${product.id}`} className="inline-flex min-h-11 w-full items-center justify-center text-sm text-slate-600 underline">Change this product</Link>
      </div>
    </section>
  );
}
