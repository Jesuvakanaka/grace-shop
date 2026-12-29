'use client';

// ZP-975: change a product from a phone: the same form as adding one, with one Save.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { OwnersOnly, send } from '@/components/websites-ui';
import type { AddedProduct } from '@/lib/websites/add-product';
import type { ProductToEdit } from '@/lib/websites/edit-product';
import { Done } from '../../add/AddProduct';
import { ProductForm, type Form } from '../../add/ProductForm';

export function EditProduct({ id }: { id: number }) {
  const { isOwner, loading: authLoading } = useAuth();
  const [data, setData] = useState<ProductToEdit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ product: AddedProduct; form: Form } | null>(null);

  const load = useCallback(async () => {
    const r = await send<ProductToEdit>(`/api/website/edit-product/${id}`);
    setError(r.ok ? null : r.data.error || 'Could not open this product.');
    if (r.ok) setData(r.data);
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    if (isOwner) load();
  }, [isOwner, load]);

  if (!authLoading && !isOwner) return <OwnersOnly />;
  return (
    <div className="max-w-2xl p-4 md:p-6">
      <Link href="/products" className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ Products</Link>
      {error && (
        <div className="card text-rose-700" role="alert">
          {error} <button type="button" className="link-btn" onClick={load}>Try again</button>
        </div>
      )}
      {saved ? (
        <Done {...saved} edited onAnother={() => { setSaved(null); setData(null); load(); window.scrollTo(0, 0); }} />
      ) : data ? (
        <>
          <ProductForm choices={data} from={null} product={data.product} onSaved={(product, form) => { setSaved({ product, form }); window.scrollTo(0, 0); }} />
          <p className="mt-4 text-center text-sm">
            <Link href={`/products?edit=${id}&more=1`} className="inline-flex min-h-11 items-center text-slate-600 underline">Video, measurements, reviews and AI help</Link>
          </p>
        </>
      ) : (
        !error && <p className="text-slate-500">Loading…</p>
      )}
    </div>
  );
}
