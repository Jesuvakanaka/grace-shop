'use client';

// ZP-975: change a product from a phone: the same form as adding one, with one Save.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LiveMessage } from '@/components/LiveMessage';
import { addsProducts, isHelp } from '@/lib/access';
import { OwnersOnly, send } from '@/components/websites-ui';
import type { AddedProduct } from '@/lib/websites/add-product';
import type { ProductToEdit } from '@/lib/websites/edit-product';
import { Done } from '../../add/AddProduct';
import { forgetDraft, ProductForm, type Form } from '../../add/ProductForm';

export function EditProduct({ id }: { id: number }) {
  const { isOwner, user, loading: authLoading } = useAuth();
  const mayAdd = addsProducts(user?.role) || isHelp(user?.role);
  const [data, setData] = useState<ProductToEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [saved, setSaved] = useState<{ product: AddedProduct; form: Form } | null>(null);

  const [gone, setGone] = useState<'deleted' | 'hidden' | null>(null);

  const load = useCallback(async () => {
    const r = await send<ProductToEdit>(`/api/website/edit-product/${id}`);
    setError(r.ok ? null : r.data.error || 'Could not open this product.');
    setRefused(r.status === 403);
    if (r.ok) setData(r.data);
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    if (mayAdd) load();
  }, [mayAdd, load]);

  if (!authLoading && !mayAdd) return <OwnersOnly />;
  return (
    <div className="max-w-2xl p-4 md:p-6">
      <Link href="/products" className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ Products</Link>
      {error && (
        <div className="card text-rose-700" role="alert">
          {error} {!refused && <button type="button" className="link-btn" onClick={load}>Try again</button>}
        </div>
      )}
      {gone && data ? <Gone how={gone} name={data.product.name} /> : saved ? (
        <Done {...saved} edited noWebsite={!data?.websites.length} onAnother={() => { setSaved(null); setData(null); load(); window.scrollTo(0, 0); }} />
      ) : data ? (
        <>
          <ProductForm choices={data} from={null} product={data.product} onSaved={(product, form) => { setSaved({ product, form }); window.scrollTo(0, 0); }} />
          {isOwner && <p className="mt-4 text-center text-sm">
            <Link href={`/products?edit=${id}&more=1`} className="inline-flex min-h-11 items-center text-slate-600 underline">Video, measurements, reviews and AI help</Link>
          </p>}
          {isOwner && !isHelp(user?.role) && <Remove product={data.product} deletable={data.canDelete} onDone={(how) => { forgetDraft(id); setGone(how); window.scrollTo(0, 0); }} />}
        </>
      ) : (
        !error && <p className="text-slate-500">Loading…</p>
      )}
    </div>
  );
}

/** Deletes a product that was never sold; one that was sold can only leave the websites. */
function Remove({ product, deletable, onDone }: { product: ProductToEdit['product']; deletable: boolean; onDone: (how: 'deleted' | 'hidden') => void }) {
  const [canDelete, setCanDelete] = useState(deletable);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    const r = await send<{ sold?: boolean }>(`/api/website/edit-product/${product.id}${canDelete ? '' : '?from=websites'}`, 'DELETE');
    setBusy(false);
    // Already gone, perhaps because the first answer was lost on the way.
    if (r.ok || (canDelete && r.status === 404)) return onDone(canDelete ? 'deleted' : 'hidden');
    if (r.data.sold) setCanDelete(false);
    setError(r.data.error || 'That did not work. Try again.');
  };
  const onShow = product.websiteIds.length > 0;
  return (
    <section className="mt-6 border-t border-slate-200 pt-4 text-center" aria-label="Remove this product">
      {!canDelete && <p className="text-sm text-slate-600">{onShow ? 'This product has been sold or reviewed, so it stays in your records. You can take it off your websites.' : 'This product has been sold or reviewed, so it stays in your records. No website shows it.'}</p>}
      {(canDelete || onShow) && <button type="button" className="link-btn min-h-11 text-rose-700" disabled={busy} onClick={() => setAsking(true)} data-testid="remove-product">{busy ? 'One moment…' : canDelete ? 'Delete this product' : 'Take it off all websites'}</button>}
      <LiveMessage tone="error" className="mt-1 text-sm text-rose-700">{error}</LiveMessage>
      <ConfirmDialog
        open={asking}
        title={canDelete ? 'Delete this product?' : 'Take it off all websites?'}
        message={canDelete ? `“${product.name}” and its stock count will be gone for good. You cannot undo this.` : `Customers will not see “${product.name}” any more. It stays in Products and in your sales, and you can show it again later.`}
        confirmText={canDelete ? 'Delete' : 'Take it off'}
        variant="danger"
        onCancel={() => setAsking(false)}
        onConfirm={go}
      />
    </section>
  );
}

function Gone({ how, name }: { how: 'deleted' | 'hidden'; name: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  return (
    <section className="card space-y-4" data-testid="product-gone">
      <h1 ref={title} tabIndex={-1} className="break-words text-xl font-bold text-slate-900 outline-none">{how === 'deleted' ? `${name} is deleted` : `${name} is off your websites`}</h1>
      {how === 'hidden' && <p className="text-slate-900">It is still in Products. Change it there and tick a website to show it again.</p>}
      <Link href="/products" className="btn btn-primary min-h-12 w-full">Back to products</Link>
    </section>
  );
}
