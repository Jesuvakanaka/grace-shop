'use client';

// ZP-975: one website: its details, and what it shows for each product. Made for a phone first.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { mayOpen } from '@/lib/access';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { focusField, Field, OwnersOnly, Picture, priceLabel, send, UploadButton } from '@/components/websites-ui';
import type { Design } from '@/lib/brand';
import type { Website } from '@/lib/business-context';
import type { ApprovalResult, WebsiteProduct } from '@/lib/websites/service';
import { checkWebsitePatch, SITE_NAME_MAX, SITE_TAGLINE_MAX, SITE_TERMS_MAX } from '@/lib/websites/validate';
import { ColourPicker } from './ColourPicker';
import { DesignPicker } from './DesignPicker';
import { GetReady, JustOpened } from './GetReady';
import { ownWords } from './own/groups';
import { OfferSheet } from './OfferSheet';

type Page = { site: Website; products: WebsiteProduct[]; total: number; pageSize: number; waiting: number; designs: Design[] };
type Which = 'all' | 'showing' | 'waiting';
type Errors = Record<string, string>;

export function SiteEditor({ siteId, openProduct, search }: { siteId: string; openProduct: number | null; search: string }) {
  const { isOwner, user, loading: authLoading } = useAuth();
  const [site, setSite] = useState<Website | null>(null);
  const [designs, setDesigns] = useState<Design[]>([]);
  const [products, setProducts] = useState<WebsiteProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(1);
  const [q, setQ] = useState(search);
  const [which, setWhich] = useState<Which>('all');
  const [waiting, setWaiting] = useState(0);
  const [approving, setApproving] = useState(false);
  const [results, setResults] = useState<ApprovalResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<WebsiteProduct | null>(null);
  const [justOpened, setJustOpened] = useState(false);
  const [lookLink, setLookLink] = useState<string | null>(null);
  const toast = useToast();
  const latest = useRef(0);
  const toOpen = useRef(openProduct); // from a link that also searches for it
  const url = `/api/website/sites/${encodeURIComponent(siteId)}`;

  const load = useCallback(async (page: number) => {
    const mine = ++latest.current;
    setLoading(true);
    const r = await send<Page>(`${url}?${new URLSearchParams({ q, page: String(page), ...(which === 'showing' ? { showing: '1' } : which === 'waiting' ? { waiting: '1' } : {}) })}`);
    if (mine !== latest.current) return; // a newer search has started
    setLoading(false);
    setError(r.ok ? null : r.data.error || 'Could not load this website.');
    if (!r.ok) return;
    setSite(r.data.site);
    setDesigns(r.data.designs);
    setTotal(r.data.total);
    setWaiting(r.data.waiting);
    setPageSize(r.data.pageSize);
    const wanted = r.data.products.find((p) => p.id === toOpen.current);
    toOpen.current = null;
    if (wanted) setEditing(wanted);
    setProducts((old) => (page === 1 ? r.data.products : [...old, ...r.data.products.filter((p) => !old.some((o) => o.id === p.id))]));
  }, [url, q, which]);

  /** Says yes to every waiting product in the list. The answer names each one that could not be shown, with its reason. */
  const approveAll = async () => {
    setApproving(true);
    const r = await send<{ results: ApprovalResult[] }>(`${url}/approve`, 'POST', { items: products.filter((p) => p.waiting).map((p) => ({ id: p.id, seen: p.seen })) });
    setApproving(false);
    if (!r.ok) return toast.error(r.data.error || 'Could not do that. Try again.');
    setResults(r.data.results);
    load(1);
  };

  useEffect(() => {
    if (!isOwner) return;
    const t = setTimeout(() => load(1), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [isOwner, load, q]);

  if (!authLoading && !isOwner) return <OwnersOnly />;
  const back = <Link href="/website/sites" className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ Your websites</Link>;
  const problem = error && (
    <div className="card text-rose-700" role="alert">
      {error} <button type="button" className="link-btn" onClick={() => load(1)}>Try again</button>
    </div>
  );
  if (!site) return <div className="max-w-4xl p-4 md:p-6">{back}{problem || <p className="text-slate-500">Loading…</p>}</div>;

  return (
    <div className="max-w-4xl p-4 md:p-6">
      {back}
      <div className="mb-4">
        <h1 className="break-words text-2xl font-bold">{site.name}</h1>
        <a href={`https://${site.host}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center break-all text-sm text-slate-600 underline">{site.host}</a>
      </div>
      {site.open && justOpened && <div className="mb-6"><JustOpened site={site} /></div>}
      {!site.open && (
        <div className="mb-6">
          <GetReady site={site} url={url} onOpened={() => { setJustOpened(true); load(1); }} onLook={async () => setLookLink(await openLook(url, {}, toast.error))} />
          {lookLink && <a href={lookLink} target="_blank" rel="noopener noreferrer" className="link-btn inline-flex min-h-11 items-center">Open it</a>}
        </div>
      )}
      <Details key={site.id} site={site} designs={designs} url={url} onSaved={setSite} />

      {!site.wholeCatalogue && (
        <Link href={`/website/sites/${encodeURIComponent(site.id)}/own`} className="card mt-5 flex min-h-14 items-center justify-between gap-3 hover:border-brand-olive-200" data-testid="site-own">
          <span className="min-w-0">
            <span className="block text-lg font-semibold text-slate-900">Address, hours and story</span>
            <span className="block text-sm text-slate-600">{ownWords(site.own)}</span>
          </span>
          <span aria-hidden className="shrink-0 text-xl text-slate-500">›</span>
        </Link>
      )}

      <section className="card mt-5" aria-labelledby="products-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="products-title" className="text-lg font-semibold text-slate-900">Products on this website</h2>
          {mayOpen(user?.role ?? '', '/website/add') && <Link href={`/website/add?site=${encodeURIComponent(site.id)}`} className="btn btn-primary btn-sm" data-testid="site-add-product">Add product</Link>}
        </div>
        {site.wholeCatalogue ? (
          <p className="mt-1 text-sm text-slate-600">
            This is your only website, so it shows every product you publish, at the price you set there.{' '}
            <Link href="/products" className="link-btn">Open products</Link>
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-slate-600">Tap a product to show it here or take it off, and to set its name, price and photos for this website only.</p>
            <input className="input mt-4" type="search" placeholder="Search by name or item number" aria-label="Search products" value={q} onChange={(e) => setQ(e.target.value)} data-testid="site-search" />
            <div className="mt-3 flex gap-2" role="group" aria-label="Which products">
              {(['all', 'showing', ...(waiting || which === 'waiting' ? ['waiting' as const] : [])] as Which[]).map((v) => (
                <button key={v} type="button" aria-pressed={which === v} onClick={() => { setResults(null); setWhich(v); }} className={`btn btn-sm ${which === v ? 'btn-primary' : 'btn-secondary'}`} data-testid={`site-which-${v}`}>
                  {v === 'showing' ? 'On this website' : v === 'waiting' ? `Waiting for you (${waiting})` : 'All products'}
                </button>
              ))}
            </div>
            {waiting > 0 && which !== 'waiting' && (
              <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="site-waiting-note">
                {waiting === 1 ? '1 product was' : `${waiting} products were`} taken off this website because something about {waiting === 1 ? 'it' : 'them'} changed. Customers do not see {waiting === 1 ? 'it' : 'them'} until you have looked.{' '}
                <button type="button" className="link-btn" onClick={() => setWhich('waiting')}>Look now</button>
              </p>
            )}
            {which === 'waiting' && products.some((p) => p.waiting) && (
              <button type="button" className="btn btn-primary mt-3 w-full sm:w-auto" disabled={approving} onClick={approveAll} data-testid="site-approve-all">
                {approving ? 'Putting them back…' : 'They are right: show them all again'}
              </button>
            )}
            {results && (
              <div className="mt-3 rounded-md border border-slate-200 p-3 text-sm" role="status" data-testid="site-approve-results">
                <p className="m-0 font-medium text-slate-900">{results.filter((x) => x.ok).length} on show again{results.some((x) => !x.ok) ? `, ${results.filter((x) => !x.ok).length} not yet` : ''}.</p>
                <ul className="m-0 mt-1 list-none space-y-1 p-0">
                  {results.map((x) => <li key={x.id} className={x.ok ? 'text-slate-700' : 'text-amber-900'}>{x.name}: {x.ok ? 'on show again' : 'reason' in x ? x.reason : ''}</li>)}
                </ul>
              </div>
            )}
            <div className="mt-4">{problem}</div>
            <ul className="divide-y divide-slate-100" data-testid="site-products">
              {products.map((p) => <ProductRow key={p.id} product={p} onOpen={() => setEditing(p)} />)}
            </ul>
            {!error && !loading && products.length === 0 && <p className="py-4 text-sm text-slate-500">No products found.</p>}
            <LiveMessage tone="done" className="py-3 text-sm text-slate-500">{loading && 'Loading…'}</LiveMessage>
            {!loading && !error && products.length < total && (
              <button type="button" className="btn btn-secondary mt-3 w-full" onClick={() => load(Math.floor(products.length / pageSize) + 1)}>
                Show more ({total - products.length} left)
              </button>
            )}
          </>
        )}
      </section>
      {editing && (
        <OfferSheet
          key={editing.id}
          siteName={site.name}
          url={`${url}/products/${editing.id}`}
          product={editing}
          onClose={() => setEditing(null)}
          onChanged={() => { setEditing(null); load(1); }}
          onSaved={(p) => {
            setEditing(null);
            setProducts((all) => all.map((x) => (x.id === p.id ? p : x)));
            if (editing.waiting && !p.waiting) setWaiting((n) => Math.max(0, n - 1));
          }}
        />
      )}
    </div>
  );
}

function ProductRow({ product: p, onOpen }: { product: WebsiteProduct; onOpen: () => void }) {
  const on = p.ready && !!p.offer?.live;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-14 w-full items-center gap-3 py-3 text-left" data-testid={`site-product-${p.id}`}>
        <Picture imageKey={(p.offer ?? p.start).imageKeys[0]} size={56} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-slate-900">{p.offer?.title ?? p.start.title}</span>
          <span className="block text-sm text-slate-600">{p.offer ? priceLabel(p.offer.priceUsd) : 'No price set for this website'}</span>
          <span className="block text-xs text-slate-500">{p.itemNumber} · {p.stock} in stock</span>
          {p.waiting && <span className="mt-0.5 block break-words text-xs text-amber-900" data-testid={`site-why-${p.id}`}>{p.waiting.by} changed {p.waiting.words}{p.waiting.now?.length ? `. ${p.waiting.now.join('. ')}` : ''}</span>}
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${on ? 'bg-emerald-100 text-emerald-800' : p.waiting ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
          {on ? 'On show' : p.waiting ? 'Waiting for you' : p.needs ? 'Not ready' : 'Off'}
        </span>
      </button>
    </li>
  );
}

// The page is opened at once and filled when the link is there: a phone blocks a page that opens later. Gives the link when it was blocked.
async function openLook(url: string, look: object, failed: (message: string) => void): Promise<string | null> {
  const page = window.open('about:blank', '_blank');
  const r = await send<{ url: string }>(`${url}/look`, 'POST', look);
  if (!r.ok) {
    page?.close();
    failed(r.data.error || 'Could not open the website. Try again.');
    return null;
  }
  if (!page) return r.data.url;
  page.opener = null;
  page.location.replace(r.data.url);
  return null;
}

const FIELD_IDS = { name: 'site-name', tagline: 'site-tagline', whatsappNumber: 'site-whatsapp', sells: 'site-sells', terms: 'site-terms' };

const formOf = (s: Website) => ({ name: s.name, tagline: s.tagline, logoKey: s.logoKey, whatsappNumber: s.whatsappNumber ?? '', sells: s.sells, design: s.design, mainColour: s.mainColour, background: s.background, terms: s.terms });

function Details({ site, designs, url, onSaved }: { site: Website; designs: Design[]; url: string; onSaved: (s: Website) => void }) {
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState(formOf(site));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setLink(null);
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in patch))));
  };

  const tryLook = async () => {
    setLink(null);
    const { sells, design, mainColour, background } = form;
    setLink(await openLook(url, { sells, design, mainColour, background }, toast.error));
  };

  /** The button is far below the fields: go to the first one that is not right. */
  const showErrors = (all: Errors) => {
    setErrors(all);
    focusField(Object.entries(FIELD_IDS).find(([k]) => all[k as keyof Errors])?.[1]);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const before = formOf(site);
    const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== before[k as keyof typeof before]));
    if (!Object.keys(changed).length) return toast.info('No changes to save');
    const check = checkWebsitePatch(changed);
    if (!check.ok) return showErrors(check.errors);
    setSaving(true);
    const r = await send<{ site: Website }>(url, 'PATCH', check.value);
    setSaving(false);
    if (!r.ok) {
      showErrors(r.data.fieldErrors ?? {});
      toast.error(r.data.error || 'Could not save. Try again.');
      return;
    }
    onSaved(r.data.site);
    setForm(formOf(r.data.site));
    toast.success('Saved');
    router.refresh(); // the back office may carry this name and logo too
  };

  return (
    <form onSubmit={save} noValidate className="card space-y-4" data-testid="site-details">
      <h2 className="text-lg font-semibold text-slate-900">About this website</h2>
      <Field id="site-name" label="Website name" error={errors.name}>
        <input id="site-name" aria-labelledby="site-name-label" className={errors.name ? 'input-error' : 'input'} maxLength={SITE_NAME_MAX} value={form.name} aria-invalid={!!errors.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field id="site-tagline" label="Short line under the name (optional)" error={errors.tagline}>
        <input id="site-tagline" aria-labelledby="site-tagline-label" className={errors.tagline ? 'input-error' : 'input'} maxLength={SITE_TAGLINE_MAX} value={form.tagline} aria-invalid={!!errors.tagline} onChange={(e) => set({ tagline: e.target.value })} />
      </Field>
      <div>
        <span className="text-sm font-medium text-slate-700">Logo</span>
        <div className="mt-1.5 flex items-center gap-3">
          <Picture imageKey={form.logoKey} size={64} alt="Logo" />
          <UploadButton label={form.logoKey ? 'Change logo' : 'Add logo'} testId="site-logo-file" onDone={(logoKey) => set({ logoKey })} onError={(m) => toast.error(m)} onBusy={setUploading} />
          {form.logoKey && <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ logoKey: null })}>Remove</button>}
        </div>
        <p className="mt-1 text-xs text-rose-700" role="alert">{errors.logoKey}</p>
      </div>
      <Field id="site-whatsapp" label="WhatsApp number" hint="Customers of this website write to this number. Example: 077 123 4567" error={errors.whatsappNumber}>
        <input id="site-whatsapp" aria-labelledby="site-whatsapp-label" type="tel" inputMode="tel" className={errors.whatsappNumber ? 'input-error' : 'input'} value={form.whatsappNumber} aria-invalid={!!errors.whatsappNumber} onChange={(e) => set({ whatsappNumber: e.target.value })} />
      </Field>
      <Field id="site-sells" label="What does this website sell?" hint="The website uses words that fit: looks and pieces for fashion, products for anything else." error={errors.sells}>
        <select id="site-sells" aria-labelledby="site-sells-label" className="input" value={form.sells} onChange={(e) => set({ sells: e.target.value as Website['sells'] })}>
          <option value="fashion">Clothes and fashion</option>
          <option value="other">Other products</option>
        </select>
      </Field>
      <Field id="site-terms" label="Paying and exchanges" hint="How customers pay, collect or get a delivery, and change something that does not fit or work. It gets a page of its own on your website." error={errors.terms}>
        <textarea id="site-terms" aria-labelledby="site-terms-label" className={errors.terms ? 'input-error' : 'input'} rows={5} maxLength={SITE_TERMS_MAX} placeholder={'For example:\nPay with EcoCash, card or cash.\nCollect at our shop, or ask us about delivery.\nExchange within 7 days with your receipt.'} value={form.terms} aria-invalid={!!errors.terms} onChange={(e) => set({ terms: e.target.value })} />
      </Field>
      <DesignPicker value={form.design} saved={site.design} inPlan={designs} colours={form} error={errors.design} onChange={(design) => set({ design })} />
      <ColourPicker name={form.name} sells={form.sells} value={form} errors={errors} onChange={set} />
      <div>
        <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={tryLook} data-testid="site-try">See it with your products</button>
        <p className="m-0 mt-1.5 text-xs text-slate-500">Opens your website in this design and these colours. Only you see it, for 30 minutes. Customers see no change until you save.</p>
        {link && <a href={link} target="_blank" rel="noopener noreferrer" className="link-btn inline-flex min-h-11 items-center" data-testid="site-try-link">Open it</a>}
      </div>
      <button type="submit" className="btn btn-primary w-full sm:w-auto" disabled={saving || uploading} data-testid="site-save">{saving ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
