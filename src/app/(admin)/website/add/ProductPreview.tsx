'use client';

// ZP-975: the product as customers will see it, before it is saved. One look for each chosen website.
import { useEffect, useRef, useState } from 'react';
import { ASK_FOR_PRICE, formatPriceUsd } from '@/components/storefront/product';
import { imageUrlForKey, isValidImageKey } from '@/lib/storage/keys';
import type { AddProductChoices } from '@/lib/websites/add-product';
import { previewOf, type OwnOffer, type PreviewInput } from '@/lib/websites/preview';
import { colourStyle } from '@/lib/websites/colours';

type Site = AddProductChoices['websites'][number];
const missing = 'text-slate-500 italic';

export function ProductPreview({ input, sites, shown, own, saveLabel, onSave, onClose }: { input: PreviewInput; sites: Site[]; shown: boolean; own: (websiteId: string) => OwnOffer | undefined; saveLabel: string; onSave: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [siteId, setSiteId] = useState(sites[0].id);
  const [photo, setPhoto] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const site = sites.find((s) => s.id === siteId) ?? sites[0];
  const p = previewOf(input, site.sells, own(site.id));
  const photos = p.imageKeys.filter(isValidImageKey);
  const main = photos[Math.min(photo, photos.length - 1)];
  const price = formatPriceUsd(p.priceUsd);

  return (
    <dialog ref={dialog} aria-labelledby="preview-heading" className="sf-dialog bg-brand-cream-50 text-brand-ink sm:m-auto! sm:h-[92vh]! sm:max-w-[440px]! sm:rounded-lg" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }} data-testid="preview">
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white py-1.5 pl-4 pr-2">
          <h2 id="preview-heading" className="text-base font-medium">What customers will see</h2>
          <button type="button" aria-label="Close" className="tap flex h-11 w-11 items-center justify-center text-2xl" onClick={() => dialog.current?.close()}><span aria-hidden>×</span></button>
        </div>
        {sites.length > 1 && (
          <div role="group" aria-label="Website" className="flex shrink-0 flex-wrap gap-2 border-b border-slate-200 bg-white px-4 py-2">
            {sites.map((s) => (
              <button key={s.id} type="button" aria-pressed={s.id === site.id} onClick={() => { setSiteId(s.id); setPhoto(0); }} className={`btn min-h-11 max-w-full px-3 text-sm ${s.id === site.id ? 'btn-primary' : 'btn-secondary'}`}><span className="min-w-0 break-words">{s.name}</span></button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-brand-cream-50" style={colourStyle(site.colours)} data-testid="preview-page">
          {!shown && <p className="m-0 bg-brand-lime/40 px-4 py-2 text-sm">No website is ticked, so customers will not see it yet. This is how it would look on {site.name}.</p>}
          {main ? (
            // eslint-disable-next-line @next/next/no-img-element -- a private picture, not published yet
            <img src={imageUrlForKey(main)} alt={p.name || 'Main photo'} className="block h-[48vh] w-full bg-white object-contain" />
          ) : <div className={`flex aspect-[4/3] w-full items-center justify-center bg-white text-sm ${missing}`}>No photo yet</div>}
          {photos.length > 1 && (
            <div role="group" aria-label="Photos" className="flex gap-2 overflow-x-auto px-4 pt-3">
              {photos.map((k, i) => (
                <button key={k} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={k === main} onClick={() => setPhoto(i)} className={`tap shrink-0 border-2 ${k === main ? 'border-brand-ink' : 'border-transparent'}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrlForKey(k)} alt="" className="h-16 w-14 object-cover" />
                </button>
              ))}
            </div>
          )}
          <div className="space-y-4 px-4 pb-6 pt-4">
            <div>
              {p.category && <p className="m-0 text-xs font-medium uppercase tracking-[0.18em] text-brand-olive-700">{p.category}</p>}
              <p className="m-0 mt-1 break-words font-serif text-[26px] font-semibold leading-tight" data-testid="preview-name">{p.name || <span className={missing}>No name yet</span>}</p>
              <p className="m-0 mt-2 flex flex-wrap items-center gap-2.5 text-xl font-medium">
                <span data-testid="preview-price">{p.askForPrice ? ASK_FOR_PRICE : price ? (p.priceFrom ? `From ${price}` : price) : <span className={`text-base ${missing}`}>No price yet</span>}</span>
                {p.name && p.badge && <span className="rounded-[2px] border border-brand-olive-700/50 px-2 py-1 text-[10px] font-semibold uppercase leading-none tracking-[0.16em] text-brand-olive-700">{p.badge.label}</span>}
              </p>
            </div>
            {p.sizes.length > 0 && (
              <div>
                <p className="m-0 text-sm text-slate-600">Sizes</p>
                <ul className="m-0 mt-1 flex list-none flex-wrap gap-2 p-0">{p.sizes.map((s) => <Option key={s} name={s} out={p.sizesOut.includes(s)} wide={false} />)}</ul>
              </div>
            )}
            {p.colours.length > 0 && (
              <div>
                <p className="m-0 text-sm text-slate-600">Colours</p>
                <ul className="m-0 mt-1 flex list-none flex-wrap gap-2 p-0" data-testid="preview-colours">{p.colours.map((c) => <Option key={c} name={c} out={p.coloursOut.includes(c)} wide />)}</ul>
                {p.pairsOut.length > 0 && <p className="m-0 mt-2 text-xs text-slate-600" data-testid="preview-pairs-out">Crossed out once a customer chooses the other one: {p.pairsOut.map(([sz, c]) => `${sz} in ${c}`).join(', ')}.</p>}
              </div>
            )}
            {p.details.length > 0 && (
              <dl className="m-0 text-sm">
                {p.details.map((d) => <div key={d.label} className="grid grid-cols-[8.5rem_1fr] gap-3 border-b border-brand-ink/10 py-2"><dt className="text-slate-600">{d.label}</dt><dd className="m-0 min-w-0 break-words">{d.value}</dd></div>)}
              </dl>
            )}
            {p.description && <p className="m-0 whitespace-pre-line break-words text-[15px] leading-relaxed">{p.description}</p>}
          </div>
        </div>
        <div className="flex shrink-0 gap-3 border-t border-slate-200 bg-white px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
          <button type="button" className="btn btn-secondary min-h-12 flex-1" onClick={() => dialog.current?.close()}>Change it</button>
          <button type="button" className="btn btn-primary min-h-12 flex-1" onClick={() => { dialog.current?.close(); onSave(); }} data-testid="preview-save"><span className="min-w-0 break-words">{saveLabel}</span></button>
        </div>
      </div>
    </dialog>
  );
}

/** A size or colour as the website shows it: crossed out when it is finished. */
function Option({ name, out, wide }: { name: string; out: boolean; wide: boolean }) {
  return (
    <li className={`flex min-h-10 ${wide ? '' : 'min-w-10'} items-center justify-center rounded-[2px] border px-3 text-sm ${out ? 'border-brand-ink/15 bg-transparent text-slate-500 line-through' : 'border-brand-ink/30 bg-white'}`} data-out={out || undefined}>
      {name}{out && <span className="sr-only">, sold out</span>}
    </li>
  );
}
