'use client';

// ZP-975: what one website shows for one product.
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/Toast';
import { Sheet } from '@/components/ui/Sheet';
import { focusField, Field, Picture, send, UploadButton } from '@/components/websites-ui';
import { PUBLIC_NAME_MAX } from '@/lib/website/labels';
import type { OfferEvent } from '@/lib/websites/approval';
import type { WebsiteProduct } from '@/lib/websites/service';
import { checkOffer, priceFromText } from '@/lib/websites/validate';

// The same words as STALE in src/lib/websites/approval.ts, which is server only.
const STALE = 'This changed after you looked at it. Look at it again, then say yes.';

/** onChanged: the product changed after this sheet opened, so what it shows is old: the list is read again. */
type Props = { siteName: string; url: string; product: WebsiteProduct; onClose: () => void; onSaved: (p: WebsiteProduct) => void; onChanged: () => void };

export function OfferSheet({ siteName, url, product, onClose, onSaved, onChanged }: Props) {
  const toast = useToast();
  const first = product.offer ?? product.start;
  // Waiting for a yes: ticked, so that saving shows it again.
  const [live, setLive] = useState(product.offer ? (product.offer.live || !!product.waiting) && !product.needs : !product.needs);
  const [events, setEvents] = useState<OfferEvent[] | null>(null);
  const [showEvents, setShowEvents] = useState(false);
  const [goingBack, setGoingBack] = useState<number | null>(null);
  const [title, setTitle] = useState(first.title);
  const [ask, setAsk] = useState(!!product.offer && product.offer.priceUsd === null);
  const [price, setPrice] = useState(first.priceUsd === null ? '' : first.priceUsd.toFixed(2));
  const [chosen, setChosen] = useState(first.imageKeys);
  const [photos, setPhotos] = useState(product.photoKeys);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fixed = (field: string) => setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)));
  const toggle = (key: string) => {
    fixed('imageKeys');
    setChosen((c) => (c.includes(key) ? c.filter((k) => k !== key) : [...c, key]));
  };

  useEffect(() => {
    if (!showEvents || events) return;
    let stop = false;
    send<{ events: OfferEvent[] }>(url).then((r) => { if (!stop) setEvents(r.ok ? r.data.events : []); });
    return () => { stop = true; };
  }, [showEvents, events, url]);

  const goBack = async (eventId: number) => {
    setGoingBack(eventId);
    const r = await send<{ product: WebsiteProduct }>(url, 'POST', { eventId, seen: product.seen });
    setGoingBack(null);
    if (!r.ok) { toast.error(r.data.error || 'Could not put it back. Try again.'); if (r.status === 409 && r.data.error === STALE) onChanged(); return; }
    toast.success(`On show at ${siteName} as it was then`);
    onSaved(r.data.product);
  };
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const check = checkOffer({ title, priceUsd: ask ? null : (priceFromText(price) ?? 0), imageKeys: chosen, live });
    if (!check.ok) { setErrors(check.errors); return focusField(check.errors.title ? 'offer-title' : 'offer-price'); }
    setErrors({});
    setSaving(true);
    const r = await send<{ product: WebsiteProduct }>(url, 'PUT', { ...check.value, seen: product.seen });
    setSaving(false);
    if (!r.ok) {
      setErrors(r.data.fieldErrors ?? {});
      toast.error(r.data.error || 'Could not save. Try again.');
      if (r.status === 409 && r.data.error === STALE) onChanged();
      return;
    }
    toast.success(r.data.product.waiting ? `Saved. The owner must look before ${siteName} shows it` : live ? `On show at ${siteName}` : `Saved. Not on show at ${siteName}`);
    onSaved(r.data.product);
  };

  return (
    <Sheet open onClose={onClose} title={product.name}>
      <form onSubmit={save} noValidate className="space-y-4" data-testid="offer-form">
        <p className="text-sm text-slate-600">These details are for {siteName} only. {product.stock} in stock, shared by all your websites.</p>
        {product.waiting && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="offer-waiting">
            {siteName} took this product off on {when(product.waiting.at)}, because {product.waiting.by} changed {product.waiting.words}. {product.waiting.now?.length ? `${product.waiting.now.join('. ')}. ` : ''}Check it below. When it is right, save, and customers see it again.
          </p>
        )}
        {!product.needs ? (
          <label className="flex min-h-11 items-center gap-3 font-medium text-slate-900">
            <input type="checkbox" className="h-5 w-5" checked={live} onChange={(e) => setLive(e.target.checked)} data-testid="offer-live" />
            Show on {siteName}
          </label>
        ) : (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            No website can show this product yet. {product.needs}{' '}
            <Link href={`/website/products/${product.id}`} className="link-btn">Open this product</Link>
          </p>
        )}
        <Field id="offer-title" label="Name on this website" error={errors.title}>
          <input id="offer-title" aria-labelledby="offer-title-label" className={errors.title ? 'input-error' : 'input'} maxLength={PUBLIC_NAME_MAX} value={title} aria-invalid={!!errors.title} onChange={(e) => { fixed('title'); setTitle(e.target.value); }} />
        </Field>
        <Field id="offer-price" label="Price on this website (US$)" error={errors.priceUsd}>
          <input id="offer-price" aria-labelledby="offer-price-label" inputMode="decimal" className={errors.priceUsd ? 'input-error' : 'input'} disabled={ask} value={ask ? '' : price} placeholder={ask ? 'Customers ask for the price' : '0.00'} aria-invalid={!!errors.priceUsd} onChange={(e) => { fixed('priceUsd'); setPrice(e.target.value); }} />
        </Field>
        <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700">
          <input type="checkbox" className="h-5 w-5" checked={ask} onChange={(e) => { fixed('priceUsd'); setAsk(e.target.checked); }} data-testid="offer-ask" />
          Hide the price. Customers ask for it on WhatsApp.
        </label>
        <div>
          <p className="text-sm font-medium text-slate-700">Photos on this website</p>
          <p className="text-xs text-slate-500">Tap to choose. Number 1 is the main photo.</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {photos.map((key, i) => {
              const n = chosen.indexOf(key) + 1;
              return (
                <button key={key} type="button" aria-pressed={n > 0} aria-label={n ? `Photo ${i + 1}, chosen as number ${n}` : `Photo ${i + 1}, not chosen`} onClick={() => toggle(key)} className={`tap relative rounded-md ${n ? 'ring-2 ring-brand-olive' : 'opacity-60'}`} data-testid={`offer-photo-${i}`}>
                  <Picture imageKey={key} size={76} />
                  {n > 0 && <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-brand-olive text-xs font-bold text-white" aria-hidden>{n}</span>}
                </button>
              );
            })}
            <UploadButton
              label="Add photo"
              testId="offer-photo-file"
              onBusy={setUploading}
              onError={(m) => toast.error(m)}
              onDone={(key) => {
                fixed('imageKeys');
                setPhotos((p) => (p.includes(key) ? p : [...p, key]));
                setChosen((c) => (c.includes(key) ? c : [...c, key]));
              }}
            />
          </div>
          <p className="mt-1 text-xs text-rose-700" role="alert">{errors.imageKeys}</p>
        </div>
        <div className="flex gap-3 pt-1">
          <button type="submit" className="btn btn-primary flex-1" disabled={saving || uploading} data-testid="offer-save">{saving ? 'Saving…' : product.waiting && live ? 'It is right: show it again' : 'Save'}</button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        </div>
        {product.offer && (
          <div className="border-t border-slate-100 pt-2">
            <button type="button" className="link-btn min-h-11" aria-expanded={showEvents} onClick={() => setShowEvents((v) => !v)} data-testid="offer-history-toggle">
              {showEvents ? 'Hide what happened before' : 'What happened before'}
            </button>
            {showEvents && (
              <ul className="m-0 list-none space-y-3 p-0" data-testid="offer-history">
                {!events && <li className="text-sm text-slate-500">Loading…</li>}
                {events?.length === 0 && <li className="text-sm text-slate-500">Nothing is written down yet for this product on this website.</li>}
                {events?.map((ev, i) => (
                  <li key={ev.id} className="text-sm">
                    <span className="block font-medium text-slate-900">{ev.words}</span>
                    <span className="block text-slate-600">{when(ev.at)} · {ev.by} · {ev.title} · {ev.priceUsd === null ? 'Ask for the price' : `$${ev.priceUsd.toFixed(2)}`} · {ev.imageKeys.length} photo{ev.imageKeys.length === 1 ? '' : 's'}</span>
                    {ev.canGoBack && i > 0 && (
                      <button type="button" className="btn btn-secondary btn-sm mt-1" disabled={goingBack !== null} onClick={() => goBack(ev.id)} data-testid={`offer-back-${ev.id}`}>
                        {goingBack === ev.id ? 'Putting it back…' : 'Show it like this again'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>
    </Sheet>
  );
}
