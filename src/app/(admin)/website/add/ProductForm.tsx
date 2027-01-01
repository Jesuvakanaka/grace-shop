'use client';

// ZP-975: the form for adding or changing a product and choosing the websites that show it.
import { seenToKeep, sitesOnRestore } from '@/lib/websites/draft-sites';
import { variantId, variantKeys, variantLabel, VARIANTS_MAX, type VariantCount, type VariantKey } from '@/lib/websites/variants';
import { finishedOptions, splitOptions } from '@/lib/storefront/product-enquiry';
import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { LiveMessage } from '@/components/LiveMessage';
import { Field, Picture, priceLabel, send, UploadButton } from '@/components/websites-ui';
import { CATEGORY_NAME_MAX, GALLERY_MAX_IMAGES, PUBLIC_DESCRIPTION_MAX, PUBLIC_NAME_MAX, SHORT_TEXT_MAX } from '@/lib/website/labels';
import { CONDITIONS, RAM_SIZES, readSpecs, sizeLabel, SPEC_KEYS, SPEC_TEXT_MAX, STORAGE_SIZES } from '@/lib/storefront-model/specs';
import type { AddedProduct, AddProductChoices } from '@/lib/websites/add-product';
import type { ProductToEdit } from '@/lib/websites/edit-product';
import { ProductPreview } from './ProductPreview';
import { checkEditedProduct, checkNewProduct, countFromText, ITEM_NUMBER_MAX, priceFromText } from '@/lib/websites/validate';

const NEW = 'new';
const NO_SPECS = { brand: '', model: '', ramGb: '', storageGb: '', condition: '', warranty: '', inBox: '' };
const EMPTY = { name: '', imageKeys: [] as string[], price: '', hidePrice: false, quantity: '', category: '', newCategory: '', websiteIds: [] as string[], description: '', sizes: '', colours: '', sizesOut: [] as string[], coloursOut: [] as string[], countEach: false, counts: {} as Record<string, string>, priceEach: false, diffs: {} as Record<string, string>, cost: '', itemNumber: '', specs: NO_SPECS };
export type Form = typeof EMPTY;
/** In the order they are on the screen: the first wrong one is brought into view. */
const FIELDS = { imageKeys: 'add-photos', name: 'add-name', priceUsd: 'add-price', quantity: 'add-quantity', categoryId: 'add-category', newCategory: 'add-new-category', websiteIds: 'add-websites', 'specs.brand': 'add-brand', 'specs.model': 'add-model', 'specs.ramGb': 'add-ram', 'specs.storageGb': 'add-storage', 'specs.condition': 'add-condition', 'specs.warranty': 'add-warranty', 'specs.inBox': 'add-in-box', description: 'add-description', sizes: 'add-sizes', variants: 'add-counts', costUsd: 'add-cost', itemNumber: 'add-item-number' } as const;
const MORE = ['description', 'sizes', 'colours', 'variants', 'costUsd', 'itemNumber'];

// Phones often close the page while the camera is open, so what was typed is kept until it is saved.
type Draft = Form & { stockWas?: number; variantsWas?: VariantCount[]; offersWas?: Record<string, string> };
const draftName = (id?: number) => (id ? `vyra.edit-product.${id}` : 'vyra.add-product');
function readDraft(name: string): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(name) ?? 'null');
    return d && Array.isArray(d.imageKeys) && Array.isArray(d.websiteIds) ? { ...EMPTY, ...d, specs: { ...NO_SPECS, ...d.specs }, sizesOut: Array.isArray(d.sizesOut) ? d.sizesOut : [], coloursOut: Array.isArray(d.coloursOut) ? d.coloursOut : [], countEach: d.countEach === true, counts: d.counts && typeof d.counts === 'object' ? d.counts : {}, priceEach: d.priceEach === true, diffs: d.diffs && typeof d.diffs === 'object' ? d.diffs : {} } : null;
  } catch {
    return null;
  }
}
function keepDraft(name: string, form: Draft | null) {
  try {
    if (form) sessionStorage.setItem(name, JSON.stringify(form));
    else sessionStorage.removeItem(name);
  } catch { /* private browsing: nothing is kept */ }
}

export const forgetDraft = (id: number) => keepDraft(draftName(id), null);

const formOf = (p: ProductToEdit['product']): Form => ({
  name: p.name, imageKeys: p.imageKeys, price: p.priceUsd === null ? '' : p.priceUsd.toFixed(2), hidePrice: p.hidePrice, quantity: String(p.quantity), category: p.categoryId === null ? '' : String(p.categoryId), newCategory: '',
  websiteIds: p.websiteIds, description: p.description, sizes: p.sizes, colours: p.colours, sizesOut: p.sizesOut, coloursOut: p.coloursOut, countEach: p.variants.some((v) => v.quantity !== null), counts: Object.fromEntries(p.variants.filter((v) => v.quantity !== null).map((v) => [variantId(v), String(v.quantity)])),
  priceEach: p.variants.some((v) => v.priceDiffUsd), diffs: Object.fromEntries(p.variants.filter((v) => v.priceDiffUsd).map((v) => [variantId(v), diffText(v.priceDiffUsd!)])), cost: p.costUsd === null ? '' : String(Math.round(p.costUsd * 100) / 100), itemNumber: '',
  specs: { ...NO_SPECS, ...Object.fromEntries(Object.entries(p.specs ?? {}).map(([k, v]) => [k, String(v)])) },
});

/** Adds a product, or changes `product`. */
export function ProductForm({ choices, from, product, onSaved }: { choices: AddProductChoices; from: string | null; product?: ProductToEdit['product']; onSaved: (p: AddedProduct, form: Form) => void }) {
  const { websites, categories } = choices;
  const [start] = useState<Form>(() => product ? formOf(product) : ({ ...EMPTY, websiteIds: from ? [from] : websites.length === 1 ? [websites[0].id] : [], category: categories.length ? '' : NEW }));
  const draftKey = draftName(product?.id);
  const [draft] = useState(() => readDraft(draftKey));
  const [stockWas, setStockWas] = useState(draft?.stockWas ?? product?.quantity);
  // ZP-981: the counts by size as this form got them. The server writes this person's counts only over exactly these.
  const [variantsWas, setVariantsWas] = useState(draft?.variantsWas ?? product?.variants);
  const [mustOpenAgain, setMustOpenAgain] = useState(false);
  // ZP-1331: what was typed is kept, but never the ticks of the websites when a website has something else for this product
  // now than when it was typed. Those show how it is today, so that saving cannot put back or approve what was not seen.
  const [kept] = useState(() => (draft && product ? sitesOnRestore(draft, product) : null));
  const sitesMoved = !!kept?.moved.length;
  const [looked, setLooked] = useState(false);
  const [form, setForm] = useState<Form>(() => (draft ? { ...draft, websiteIds: (kept ? kept.websiteIds : draft.websiteIds).filter((id) => websites.some((w) => w.id === id)), category: draft.category === NEW || categories.some((c) => String(c.id) === draft.category) ? draft.category : start.category } : start));
  const [restored, setRestored] = useState(!!draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [more, setMore] = useState(!!(product || form.description || form.sizes || form.colours || form.cost || form.itemNumber));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // What the kept typing says the owner has seen of the websites: today's state only once they said they looked.
  const lookedRef = useRef(false);
  const seenNow = () => seenToKeep(draft?.offersWas, product?.offersWas, sitesMoved, lookedRef.current);
  // The tick and taking it back are written down at once, not at the next keystroke: a reload right after taking it
  // back must ask again (review of 1 Jan 2027, 06:52).
  const sayLooked = (yes: boolean) => { lookedRef.current = yes; setLooked(yes); keepDraft(draftKey, { ...form, stockWas, variantsWas, offersWas: seenNow() }); };
  const change = (next: (f: Form) => Form, ...fields: string[]) => {
    setForm((f) => { const n = next(f); keepDraft(draftKey, { ...n, stockWas, variantsWas, offersWas: seenNow() }); return n; });
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !fields.includes(k))));
    setProblem(null);
  };
  const set = (patch: Partial<Form>, ...fields: string[]) => change((f) => ({ ...f, ...patch }), ...fields);

  const spec = (k: keyof typeof NO_SPECS, v: string) => change((f) => ({ ...f, specs: { ...f.specs, [k]: v } }), `specs.${k}`);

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

  const specs = { ...form.specs, ramGb: Number(form.specs.ramGb) || '', storageGb: Number(form.specs.storageGb) || '' };
  // ZP-981: counted by size and colour: the number of the product is the sum.
  const keys = form.countEach || form.priceEach ? variantKeys(form.sizes, form.colours).slice(0, VARIANTS_MAX + 1) : [];
  const fits = keys.length > 0 && keys.length <= VARIANTS_MAX;
  const counting = fits && form.countEach, pricing = fits && form.priceEach;
  /** "5", "+5" or "-2.50": how much more or less. Empty: the same price. NaN: not understood. */
  const diffOf = (k: VariantKey) => { const t = (form.diffs[variantId(k)] ?? '').trim().replace(/^\$/, '').replace(',', '.'); return !t ? 0 : /^[+-]?\d{1,5}(\.\d{1,2})?$/.test(t) ? Number(t) : NaN; };
  const countOf = (k: VariantKey) => { const t = (form.counts[variantId(k)] ?? '').trim(); return /^\d{1,5}$/.test(t) ? Number(t) : null; };
  const counted = counting ? keys.reduce((n, k) => n + (countOf(k) ?? 0), 0) : 0;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || uploading) return;
    const isNew = form.category === NEW;
    const typed = {
      name: form.name, imageKeys: form.imageKeys, hidePrice: form.hidePrice, websiteIds: form.websiteIds, description: form.description, sizes: form.sizes, colours: form.colours, sizesOut: form.sizesOut.join(', '), coloursOut: form.coloursOut.join(', '), itemNumber: form.itemNumber,
      specs,
      priceUsd: form.hidePrice && !form.price.trim() ? null : (priceFromText(form.price) ?? 0),
      quantity: counting ? counted : countFromText(form.quantity),
      variants: counting || pricing ? keys.map((k) => ({ ...k, quantity: counting ? countOf(k) : null, priceDiffUsd: pricing ? diffOf(k) : 0 })) : [],
      costUsd: form.cost.trim() ? (priceFromText(form.cost) ?? -1) : null,
      categoryId: isNew || !form.category ? null : Number(form.category), newCategory: isNew ? form.newCategory : '',
    };
    if (product && !form.websiteIds.length && !form.price.trim()) typed.priceUsd = null;
    // A box left empty or not understood is named here: sent as it is, it could be read as "not counted".
    const blank = counting ? keys.find((k) => countOf(k) === null) : undefined, odd = pricing ? keys.find((k) => Number.isNaN(diffOf(k))) : undefined;
    if (blank || odd) return showErrors({ variants: blank ? `Say how many you have of ${variantLabel(blank)}: a whole number, 0 or more.` : `Say how much more or less ${variantLabel(odd!)} costs, for example 5 or -2.50.` });
    const check = product ? checkEditedProduct({ ...typed, stockWas, variantsWas, offersWas: seenNow() ?? {} }) : checkNewProduct(typed);
    if (!check.ok) return showErrors(isNew && check.errors.categoryId ? { ...check.errors, categoryId: '', newCategory: 'Type a name for the new category.' } : check.errors);
    setSaving(true);
    setProblem(null);
    const r = await send<{ product: AddedProduct; quantity?: number; variants?: VariantCount[]; websitesChanged?: string[] }>(product ? `/api/website/edit-product/${product.id}` : '/api/website/add-product', product ? 'PUT' : 'POST', check.value);
    setSaving(false);
    if (!r.ok) {
      setProblem(r.status === 0 ? 'No connection. What you typed is kept. Check your internet and press the button again.' : r.data.error || 'Could not save. Try again.');
      // Sold meanwhile: the next press goes by the stock they have now been told.
      if (typeof r.data.quantity === 'number') setStockWas(r.data.quantity);
      // Counted again by somebody else meanwhile: the boxes now show those numbers, and the next save goes by them.
      if (Array.isArray(r.data.variants)) { const now = r.data.variants; setVariantsWas(now); setForm((f) => ({ ...f, countEach: now.some((x) => x.quantity !== null), counts: Object.fromEntries(now.filter((x) => x.quantity !== null).map((x) => [variantId(x), String(x.quantity)])) })); }
      // ZP-1331: a website has something else for this product now. What was typed is kept; opened again, the websites show as they are.
      if (Array.isArray(r.data.websitesChanged)) { keepDraft(draftKey, { ...form, stockWas, variantsWas, offersWas: seenNow() }); setMustOpenAgain(true); }
      showErrors(r.data.fieldErrors ?? {});
      return;
    }
    keepDraft(draftKey, null);
    onSaved(r.data.product, form);
  };

  const chosen = websites.filter((w) => form.websiteIds.includes(w.id));
  const fashion = (chosen.length ? chosen : websites).some((w) => w.sells === 'fashion') || !websites.length;
  // The facts stay on show once there are any, whichever websites are ticked.
  const electronics = (chosen.length ? chosen : websites).some((w) => w.sells === 'other') || !websites.length || SPEC_KEYS.some((k) => form.specs[k]);
  const button = product ? 'Save changes' : !websites.length ? 'Save product' : !chosen.length ? 'Save, show it later' : chosen.length === 1 ? `Save and show on ${chosen[0].name}` : `Save and show on ${chosen.length} websites`;

  return (
    <form ref={formRef} onSubmit={save} noValidate className="space-y-5" data-testid="add-form">
      <div>
        <h1 className="text-2xl font-bold">{product ? 'Change product' : 'Add a product'}</h1>
        {product && <p className="mt-1 text-sm text-slate-500">Item number {product.itemNumber}</p>}
        {restored && (
          <p className="mt-1 text-sm text-slate-600">
            {product ? 'These changes are not saved yet.' : 'This is what you had started.'}{' '}
            <button type="button" className="link-btn" onClick={() => { keepDraft(draftKey, null); setForm(start); setStockWas(product?.quantity); setErrors({}); setRestored(false); }}>Start again</button>
          </p>
        )}
        {sitesMoved && (
          <div className="mt-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="add-sites-moved">
            <p className="m-0">
              While you were away, something changed for this product on {new Intl.ListFormat('en').format(websites.filter((w) => kept!.moved.includes(w.id)).map((w) => w.name))}. What you typed is still here. Further down, where you choose your websites, {kept!.moved.length === 1 ? 'that website shows' : 'those websites show'} how it is today, not how you left it.
            </p>
            <label className="mt-2 flex min-h-11 items-center gap-3 font-medium">
              <input type="checkbox" className="h-5 w-5" checked={looked} onChange={(e) => sayLooked(e.target.checked)} data-testid="add-sites-looked" />
              <span>I have looked at my websites below</span>
            </label>
          </div>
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
          <input id="add-quantity" aria-labelledby="add-quantity-label" inputMode="numeric" className={errors.quantity ? 'input-error' : 'input'} placeholder="0" value={counting ? String(counted) : form.quantity} disabled={counting} aria-invalid={!!errors.quantity} onChange={(e) => set({ quantity: e.target.value }, 'quantity')} />
          {counting && <span className="text-xs text-slate-500" data-testid="add-quantity-counted">Counted by size and colour, under More details.</span>}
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

      {websites.length > 0 && <section className="card" aria-label="Where to show it">
        <fieldset id="add-websites" tabIndex={-1}>
          <legend className="text-sm font-medium text-slate-700">{websites.length > 1 ? 'Which websites show it?' : 'Show it on your website?'}</legend>
          {websites.map((w) => (
            <div key={w.id}>
            <label className="flex min-h-12 items-center gap-3 font-medium text-slate-900">
              <input type="checkbox" className="h-5 w-5" checked={form.websiteIds.includes(w.id)} onChange={(e) => { const on = e.target.checked; change((f) => ({ ...f, websiteIds: on ? [...f.websiteIds, w.id] : f.websiteIds.filter((id) => id !== w.id) }), 'websiteIds', 'categoryId'); }} data-testid={`add-site-${w.id}`} />
              <span className="min-w-0 break-words">{w.name}</span>
            </label>
            {product && <OwnDetails product={product} websiteId={w.id} />}
            </div>
          ))}
        </fieldset>
        {websites.length > 1 && <p className="text-xs text-slate-500">{product ? 'A website uses the name, price and photos above, unless you gave it its own.' : 'You can give each website its own name, price and photos later.'}</p>}
        <LiveMessage tone="error" className="mt-1 text-xs text-rose-700">{errors.websiteIds}</LiveMessage>
      </section>}

      {electronics && (
        <section className="card space-y-4" aria-label="Details customers search by" data-testid="add-specs">
          <div>
            <h2 className="text-base font-medium text-slate-900">Phones, laptops and other electronics</h2>
            <p className="text-xs text-slate-500">Customers search and filter by these. Fill in what fits and leave the rest empty. Only write what you are sure of.</p>
          </div>
          <Field id="add-brand" label="Brand" error={errors['specs.brand']}>
            <input id="add-brand" aria-labelledby="add-brand-label" list="add-brands" autoComplete="off" className={errors['specs.brand'] ? 'input-error' : 'input'} maxLength={SPEC_TEXT_MAX.brand} placeholder="For example: Samsung" value={form.specs.brand} onChange={(e) => spec('brand', e.target.value)} />
            <datalist id="add-brands">{choices.known.brands.map((b) => <option key={b} value={b} />)}</datalist>
          </Field>
          <Field id="add-model" label="Model" hint="Use the same model name for every version of it." error={errors['specs.model']}>
            <input id="add-model" aria-labelledby="add-model-label" list="add-models" autoComplete="off" className={errors['specs.model'] ? 'input-error' : 'input'} maxLength={SPEC_TEXT_MAX.model} placeholder="For example: Galaxy A15" value={form.specs.model} onChange={(e) => spec('model', e.target.value)} />
            <datalist id="add-models">{choices.known.models.map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="add-ram" label="Memory (RAM)" error={errors['specs.ramGb']}>
              <select id="add-ram" aria-labelledby="add-ram-label" className="input" value={form.specs.ramGb} onChange={(e) => spec('ramGb', e.target.value)}>
                <option value="">None</option>
                {RAM_SIZES.map((n) => <option key={n} value={n}>{sizeLabel(n)}</option>)}
              </select>
            </Field>
            <Field id="add-storage" label="Storage" error={errors['specs.storageGb']}>
              <select id="add-storage" aria-labelledby="add-storage-label" className="input" value={form.specs.storageGb} onChange={(e) => spec('storageGb', e.target.value)}>
                <option value="">None</option>
                {STORAGE_SIZES.map((n) => <option key={n} value={n}>{sizeLabel(n)}</option>)}
              </select>
            </Field>
          </div>
          <Field id="add-condition" label="Condition" error={errors['specs.condition']}>
            <select id="add-condition" aria-labelledby="add-condition-label" className="input" value={form.specs.condition} onChange={(e) => spec('condition', e.target.value)}>
              <option value="">Not said</option>
              {Object.entries(CONDITIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field id="add-warranty" label="Warranty" hint="Leave it empty if there is none." error={errors['specs.warranty']}>
            <input id="add-warranty" aria-labelledby="add-warranty-label" className={errors['specs.warranty'] ? 'input-error' : 'input'} maxLength={SPEC_TEXT_MAX.warranty} placeholder="For example: 6 months, from our shop" value={form.specs.warranty} onChange={(e) => spec('warranty', e.target.value)} />
          </Field>
          <Field id="add-in-box" label="In the box" error={errors['specs.inBox']}>
            <input id="add-in-box" aria-labelledby="add-in-box-label" className={errors['specs.inBox'] ? 'input-error' : 'input'} maxLength={SPEC_TEXT_MAX.inBox} placeholder="For example: Charger, cable, case" value={form.specs.inBox} onChange={(e) => spec('inBox', e.target.value)} />
          </Field>
        </section>
      )}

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
              <Finished kind="size" all={form.sizes} out={form.sizesOut} onChange={(sizesOut) => set({ sizesOut })} />
            </Field>
          )}
          <Field id="add-colours" label="Colours" error={errors.colours}>
            <input id="add-colours" aria-labelledby="add-colours-label" className={errors.colours ? 'input-error' : 'input'} maxLength={SHORT_TEXT_MAX} placeholder="For example: Black, Navy" value={form.colours} aria-invalid={!!errors.colours} onChange={(e) => set({ colours: e.target.value }, 'colours')} />
            <Finished kind="colour" all={form.colours} out={form.coloursOut} onChange={(coloursOut) => set({ coloursOut })} />
          </Field>
          <CountEach sizes={form.sizes} colours={form.colours} on={form.countEach} counts={form.counts} total={counted} error={errors.variants}
            pricing={form.priceEach} diffs={form.diffs} price={form.hidePrice ? null : priceFromText(form.price)} onPricing={(priceEach) => set({ priceEach }, 'variants')} onDiff={(id, text) => set({ diffs: { ...form.diffs, [id]: text } }, 'variants')}
            stockNow={product && product.variants.some((v) => v.quantity !== null) && product.variants.reduce((n, v) => n + (v.quantity ?? 0), 0) !== product.quantity ? product.quantity : null}
            onToggle={(countEach) => set({ countEach }, 'variants')} onCount={(id, text) => set({ counts: { ...form.counts, [id]: text } }, 'variants')} />
          <Field id="add-cost" label="What one cost you (US$)" hint="Customers never see this. It is used to work out your profit." error={errors.costUsd}>
            <input id="add-cost" aria-labelledby="add-cost-label" inputMode="decimal" className={errors.costUsd ? 'input-error' : 'input'} placeholder="0.00" value={form.cost} aria-invalid={!!errors.costUsd} onChange={(e) => set({ cost: e.target.value }, 'costUsd')} />
          </Field>
          {!product && (
            <Field id="add-item-number" label="Your item number" hint="Leave it empty and we will give it one." error={errors.itemNumber}>
              <input id="add-item-number" aria-labelledby="add-item-number-label" className={errors.itemNumber ? 'input-error' : 'input'} maxLength={ITEM_NUMBER_MAX} value={form.itemNumber} aria-invalid={!!errors.itemNumber} onChange={(e) => set({ itemNumber: e.target.value }, 'itemNumber')} />
            </Field>
          )}
        </div>
      </section>

      <LiveMessage tone="error" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" data-testid="add-problem">{problem}</LiveMessage>
      {websites.length > 0 && <button type="button" className="btn btn-secondary min-h-12 w-full" disabled={uploading} onClick={() => setPreviewing(true)} data-testid="add-preview">See how it will look</button>}
      {previewing && (
        <ProductPreview
          input={{
            name: form.name, imageKeys: form.imageKeys, priceUsd: priceFromText(form.price), hidePrice: form.hidePrice, quantity: countFromText(form.quantity), description: form.description, sizes: form.sizes, colours: form.colours, sizesOut: form.sizesOut, coloursOut: form.coloursOut, variants: counting || pricing ? keys.map((k) => ({ ...k, quantity: counting ? (countOf(k) ?? 0) : null, ...(pricing && Number.isFinite(diffOf(k)) && diffOf(k) ? { priceDiffUsd: diffOf(k) } : {}) })) : [], specs: readSpecs(specs), isNew: !product,
            category: form.category === NEW ? form.newCategory : (categories.find((c) => String(c.id) === form.category)?.name.replace(/ \(hidden\)$/, '') ?? ''),
          }}
          sites={chosen.length ? chosen : websites}
          shown={chosen.length > 0}
          own={(id) => { const o = product?.own.find((x) => x.websiteId === id); return o && { title: o.title, price: o.price, imageKeys: o.photos ? o.imageKeys : null }; }}
          saveLabel={product ? 'Save changes' : 'Save'}
          onSave={() => formRef.current?.requestSubmit()}
          onClose={() => setPreviewing(false)}
        />
      )}
      {mustOpenAgain && (
        <button type="button" className="btn btn-secondary min-h-12 w-full" onClick={() => window.location.reload()} data-testid="add-open-again">Open the product again</button>
      )}
      <button id="add-save" type="submit" className="btn btn-primary min-h-12 w-full" disabled={saving || uploading || mustOpenAgain || (sitesMoved && !looked)} data-testid="add-save">
        <span className="min-w-0 break-words">{saving ? 'Saving…' : uploading ? 'Waiting for the photos…' : button}</span>
      </button>
    </form>
  );
}

/** Says which website keeps details of its own, so a new price above is not a surprise there. */
function OwnDetails({ product, websiteId }: { product: ProductToEdit['product']; websiteId: string }) {
  const own = product.own.find((o) => o.websiteId === websiteId);
  const waits = product.waiting.includes(websiteId) ? (
    <p className="-mt-1 mb-2 pl-8 text-sm text-amber-800" data-testid="add-site-waiting">
      Somebody changed this product and it is off this website until you look. Saving here puts it back on show as it is now.{' '}
      <Link href={`/website/sites/${websiteId}?waiting=1`} className="link-btn">Look at what changed</Link>
    </p>
  ) : null;
  if (!own) return waits;
  const parts = [own.price && `its own price, ${own.price.usd === null ? 'hidden' : priceLabel(own.price.usd)}`, own.title && `its own name, “${own.title}”`, own.photos && 'its own photos'].filter((x): x is string => !!x);
  return (
    <>
    <p className="-mt-1 mb-2 pl-8 text-sm text-slate-600">
      It has {new Intl.ListFormat('en').format(parts)}.{' '}
      <Link href={`/website/sites/${websiteId}?product=${product.id}&q=${encodeURIComponent(product.itemNumber)}`} className="link-btn">Change them</Link>
    </p>
    {/* ZP-1331: the website's own photos themselves, so that a photo somebody changed is seen here before a save says yes to it. */}
    {own.photos && own.imageKeys.length > 0 && (
      <div className="-mt-1 mb-2 pl-8" data-testid={`add-site-photos-${websiteId}`}>
        <p className="m-0 text-xs text-slate-500">{own.imageKeys.length === 1 ? 'The photo this website shows:' : 'The photos this website shows:'}</p>
        <ul className="m-0 mt-1 flex list-none flex-wrap gap-2 p-0">
          {own.imageKeys.map((key, i) => <li key={key}><Picture imageKey={key} size={72} alt={`Photo ${i + 1} on this website`} /></li>)}
        </ul>
      </div>
    )}
    {waits}
    </>
  );
}

/** ZP-981: the owner taps the sizes or colours that are finished for now. Customers see them crossed out. */
function Finished({ kind, all, out, onChange }: { kind: 'size' | 'colour'; all: string; out: string[]; onChange: (out: string[]) => void }) {
  const options = splitOptions(all);
  if (options.length < 2) return null;
  const gone = finishedOptions(options, out.join(', '));
  return (
    <div className="mt-2" role="group" aria-label={`Which ${kind}s are finished`} data-testid={`add-${kind}s-out`}>
      <p className="m-0 text-sm text-brand-ink-soft">Finished for now? Tap the {kind}s you have none of.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((o) => {
          const on = gone.includes(o);
          return (
            <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? gone.filter((x) => x !== o) : [...gone, o])}
              className={`min-h-11 min-w-12 rounded border px-3 text-sm ${on ? 'border-brand-ink bg-brand-ink text-white line-through' : 'border-brand-ink/30 bg-white text-brand-ink'}`}>
              {o}
            </button>
          );
        })}
      </div>
      {gone.length > 0 && <p className="m-0 mt-2 text-sm text-brand-ink-soft" data-testid={`add-${kind}s-out-note`}>Customers see {gone.join(', ')} crossed out and cannot choose {gone.length === 1 ? 'it' : 'them'}.</p>}
    </div>
  );
}

/** "+5" or "-2.50", as the owner types it. */
const diffText = (d: number) => `${d > 0 ? '+' : ''}${Number.isInteger(d) ? d : d.toFixed(2)}`;

/**
 * ZP-981: how many of each size and colour, and which ones cost more or less. The product's number becomes the sum of
 * the counts; customers only learn what is finished. A price is typed as a difference, so that a website with its own
 * price for the product adds the same amount.
 */
function CountEach({ sizes, colours, on, counts, total, error, stockNow, onToggle, onCount, pricing, diffs, price, onPricing, onDiff }: {
  sizes: string; colours: string; on: boolean; counts: Record<string, string>; total: number; error?: string; stockNow: number | null
  onToggle: (on: boolean) => void; onCount: (id: string, text: string) => void
  pricing: boolean; diffs: Record<string, string>; price: number | null; onPricing: (on: boolean) => void; onDiff: (id: string, text: string) => void
}) {
  const keys = variantKeys(sizes, colours);
  if (!keys.length) return null;
  const tooMany = keys.length > VARIANTS_MAX;
  const what = keys[0].size && keys[0].colour ? 'size and colour' : keys[0].size ? 'size' : 'colour';
  const counting = on && !tooMany, priced = pricing && !tooMany;
  const box = { width: '5.5rem', flex: 'none' } as const;
  return (
    <div id="add-counts" tabIndex={-1} className="rounded border border-brand-ink/15 p-3" data-testid="add-counts">
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-slate-700" htmlFor="add-count-each">
        <input id="add-count-each" type="checkbox" className="h-5 w-5" checked={counting} disabled={tooMany} onChange={(e) => onToggle(e.target.checked)} data-testid="add-count-each" />
        Count each {what}
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-slate-700" htmlFor="add-price-each">
        <input id="add-price-each" type="checkbox" className="h-5 w-5" checked={priced} disabled={tooMany} onChange={(e) => onPricing(e.target.checked)} data-testid="add-price-each" />
        Some cost more or less
      </label>
      {tooMany && <p className="m-0 text-xs text-slate-500">There are {keys.length} of them, which is too many to do one by one ({VARIANTS_MAX} at most). The product has one number and one price.</p>}
      {(counting || priced) && (
        <>
          {counting && stockNow !== null && <p className="m-0 mt-1 rounded bg-amber-50 p-2 text-sm text-amber-900" data-testid="add-count-differs">Your stock says {stockNow}, but these add up to {total}. Something was sold or changed since you counted. Count them again and save.</p>}
          {priced && <p className="m-0 mt-1 text-xs text-slate-500" data-testid="add-price-each-hint">{price ? `The product costs $${Number.isInteger(price) ? price : price.toFixed(2)}. ` : 'Give the product a price first. '}Type how much more one costs, for example 5, or how much less, for example -2. Leave it empty for the same price. A website with its own price adds the same amount.</p>}
          <div className="mt-2 flex items-center justify-end gap-2 text-xs text-slate-500" aria-hidden>
            {counting && <span style={box} className="text-right">How many</span>}
            {priced && <span style={box} className="text-right">More or less (US$)</span>}
          </div>
          <ul className="m-0 mt-1 list-none space-y-2 p-0">
            {keys.map((k) => {
              const id = variantId(k), name = variantLabel(k);
              return (
                <li key={id} className="flex items-center justify-between gap-2">
                  <span id={`add-row-${id}`} className="min-w-0 flex-1 text-sm text-slate-700">{name}</span>
                  {counting && <input id={`add-count-${id}`} aria-label={`How many of ${name}`} inputMode="numeric" className="input text-right" style={box} placeholder="0" maxLength={5} value={counts[id] ?? ''} onChange={(e) => onCount(id, e.target.value)} data-testid="add-count" data-variant={name} />}
                  {priced && <input id={`add-diff-${id}`} aria-label={`How much more or less ${name} costs`} inputMode="text" className="input text-right" style={box} placeholder="same" maxLength={9} value={diffs[id] ?? ''} onChange={(e) => onDiff(id, e.target.value)} data-testid="add-diff" data-variant={name} />}
                </li>
              );
            })}
          </ul>
          {counting && <p className="m-0 mt-2 text-sm text-slate-700" data-testid="add-count-total"><strong>{total}</strong> in all. Customers never see these numbers, only which ones are finished.</p>}
        </>
      )}
      <LiveMessage tone="error" className="text-xs text-rose-700" data-testid="error-add-counts">{error}</LiveMessage>
    </div>
  );
}
