'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { addsProducts, isHelp } from '@/lib/access';
import { useAuth } from '@/components/AuthProvider';
import { ProductPicture } from '@/components/ProductPicture';
import { QuantityPill } from '@/components/ui/QuantityPill';
import { getMissingProductDetails } from '@/lib/product-completeness';
import { describeMissing, WEBSITE_STATUS_LABEL, type WebsiteStatus } from '@/lib/website/labels';
import type { PublishMissing } from '@/lib/storefront-model';
import { WebsiteSection } from './WebsiteSection';
import { ProductCapture } from './ProductCapture';
import { LiveMessage } from '@/components/LiveMessage';
import { useHasWebsites } from '@/components/WebsiteTabs';

// ZP-483: website status per product (owner only), from GET /api/website/products.
interface WebsiteInfo {
  id: number;
  status: WebsiteStatus;
  missing: PublishMissing[];
  categoryName: string | null;
  /** ZP-507: "Love it" hearts on the website. */
  loves: number;
}

// "Draft" = not published (ready or not); "Ready to publish" = not published and nothing missing.
type WebsiteFilter = 'all' | 'published' | 'draft' | 'ready';

interface BulkOutcome {
  message: string;
  failures: { label: string; reason: string }[];
}

const WEBSITE_BADGE: Record<WebsiteStatus, string> = {
  PUBLISHED: 'badge-success',
  DRAFT: 'badge-info',
  NOT_READY: 'badge-neutral',
};

interface Product {
  id: number;
  itemNumber: string;
  productName: string;
  publicName?: string | null;
  imageUrl: string | null;
  unitCostRmb: number;
  unitCostUsd: number;
  sellingPriceRmb: number;
  sellingPriceUsd: number;
  wholesalePriceUsd: number | null;
  wholesaleMinQuantity: number | null;
  openingQuantity: number;
  currentQuantity: number;
  notes: string | null;
  sourceFilename: string | null;
}

export default function ProductsPage() {
  const { isOwner: runs, user } = useAuth();
  // ZP-1557: Vyra's help opens a product from here. Adding, selecting many and deleting are not for them.
  const help = isHelp(user?.role), isOwner = runs && !help;
  // ZP-1552: with several businesses, somebody who only adds products may add and correct them.
  const mayEdit = addsProducts(user?.role) || help;
  // ZP-975: a business with its own websites adds and changes products on simpler screens (/website/add, /website/products).
  // What is left here for it is the list, and the extras: video, measurements, reviews, AI help.
  const hasWebsites = useHasWebsites();
  const router = useRouter();
  const edit = (p: Product) => (hasWebsites ? router.push(`/website/products/${p.id}`) : openEditModal(p));
  // One name for the owner: the one customers see, which is also the one the change screen shows.
  const nameOf = (p: Product) => (hasWebsites && p.publicName) || p.productName;
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [needsDetailsOnly, setNeedsDetailsOnly] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Product | null>(null);
  // ZP-1129: "Help me complete this product". Opened from Add Product (after the draft is saved), from Edit Product,
  // or by a link from marketing (?edit=<id>&field=<field>) that lands on the missing field.
  const [capture, setCapture] = useState<{ open: boolean; field: string | null }>({ open: false, field: null });
  const [factsVersion, setFactsVersion] = useState(0);
  const helpAfterSave = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form states
  const [formData, setFormData] = useState({
    itemNumber: '',
    productName: '',
    unitCostRmb: '',
    unitCostUsd: '',
    wholesalePriceUsd: '',
    wholesaleMinQuantity: '',
    openingQuantity: '0',
    sellingPriceUsd: '',
    currentQuantity: '',
    notes: '',
    imageUrl: '' as string | null
  });
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Edit only: send imageUrl only when the picture was changed in this form, so a
  // stale value never overwrites a main photo chosen in the Website section.
  const [imageChanged, setImageChanged] = useState(false);

  // ZP-483 website tools (owner only).
  const [website, setWebsite] = useState<Map<number, WebsiteInfo>>(new Map());
  const [websiteFilter, setWebsiteFilter] = useState<WebsiteFilter>('all');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkOutcome, setBulkOutcome] = useState<BulkOutcome | null>(null);

  const fetchWebsite = useCallback(() => {
    fetch('/api/website/products')
      .then(r => (r.ok ? r.json() : []))
      .then((rows: WebsiteInfo[]) => setWebsite(new Map(rows.map(r => [r.id, r]))))
      .catch(() => {});
    fetch('/api/website/categories')
      .then(r => (r.ok ? r.json() : []))
      .then(setCategories)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (isOwner) fetchWebsite();
  }, [isOwner, fetchWebsite]);

  const resetForm = () => {
    setFormData({
      itemNumber: '',
      productName: '',
      unitCostRmb: '',
      unitCostUsd: '',
      wholesalePriceUsd: '',
      wholesaleMinQuantity: '',
      openingQuantity: '0',
      sellingPriceUsd: '',
      currentQuantity: '',
      notes: '',
      imageUrl: null
    });
    setImagePreview(null);
    setImageChanged(false);
    setError('');
  };

  const openAddModal = () => {
    resetForm();
    setEditingProduct(null);
    setShowModal(true);
  };

  const openEditModal = (product: Product) => {
    setCapture({ open: false, field: null });
    setFormData({
      itemNumber: product.itemNumber,
      productName: product.productName,
      unitCostRmb: String(product.unitCostRmb),
      unitCostUsd: String(product.unitCostUsd),
      wholesalePriceUsd: product.wholesalePriceUsd == null ? '' : String(product.wholesalePriceUsd),
      wholesaleMinQuantity: product.wholesaleMinQuantity == null ? '' : String(product.wholesaleMinQuantity),
      openingQuantity: String(product.openingQuantity),
      sellingPriceUsd: String(product.sellingPriceUsd),
      currentQuantity: String(product.currentQuantity),
      notes: product.notes || '',
      imageUrl: product.imageUrl
    });
    setImagePreview(product.imageUrl);
    setImageChanged(false);
    setEditingProduct(product);
    setError('');
    setShowModal(true);
  };

  const fetchProducts = () => {
    fetch('/api/products')
      .then(r => r.json())
      .then(d => {
        setProducts(d); setLoading(false);
        const q = new URLSearchParams(window.location.search);
        const id = Number(q.get('edit'));
        const target = Array.isArray(d) && id ? (d as Product[]).find(p => p.id === id) : undefined;
        if (target && hasWebsites && !q.get('field') && !q.get('more')) router.replace(`/website/products/${target.id}`);
        else if (target) { openEditModal(target); setCapture({ open: !q.get('more'), field: q.get('field') }); }
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchProducts();
  }, []);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Show preview immediately
    const reader = new FileReader();
    reader.onload = (ev) => setImagePreview(ev.target?.result as string);
    reader.readAsDataURL(file);

    // Upload to server
    setUploading(true);
    try {
      const formDataUpload = new FormData();
      formDataUpload.append('file', file);
      
      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formDataUpload
      });
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      
      setFormData(prev => ({ ...prev, imageUrl: data.url }));
      setImageChanged(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      setError(message);
      setImagePreview(null);
    } finally {
      setUploading(false);
    }
  };

  const removeImage = () => {
    setFormData(prev => ({ ...prev, imageUrl: null }));
    setImagePreview(null);
    setImageChanged(true);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // The main photo was changed in the Website section: the server already
  // updated imageUrl, so the form just follows it.
  const followWebsitePicture = (url: string | null) => {
    setFormData(prev => ({ ...prev, imageUrl: url }));
    setImagePreview(url);
    setImageChanged(false);
    if (editingProduct) {
      setProducts(prev => prev.map(p => (p.id === editingProduct.id ? { ...p, imageUrl: url } : p)));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    
    try {
      const payload: Record<string, unknown> = {
        itemNumber: formData.itemNumber,
        productName: formData.productName,
        unitCostRmb: Number(formData.unitCostRmb || 0),
        unitCostUsd: Number(formData.unitCostUsd || 0),
        openingQuantity: Number(formData.openingQuantity || 0),
        // Sent as typed; the server validates it and stores empty as null (not set).
        wholesalePriceUsd: formData.wholesalePriceUsd.trim() || null,
        wholesaleMinQuantity: formData.wholesaleMinQuantity.trim() || null,
        notes: formData.notes || null,
      };
      if (!editingProduct || imageChanged) payload.imageUrl = formData.imageUrl;

      // Edit only: retail price, and stock on hand (recorded as a stock adjustment).
      let newStock: number | null = null;
      if (editingProduct) {
        const retail = formData.sellingPriceUsd.trim() === '' ? 0 : Number(formData.sellingPriceUsd);
        if (!Number.isFinite(retail) || retail < 0) throw new Error('Retail price must be a number of 0 or more.');
        payload.sellingPriceUsd = retail;
        const stockText = formData.currentQuantity.trim();
        if (!/^\d+$/.test(stockText)) throw new Error('Stock on hand must be a whole number of 0 or more.');
        if (Number(stockText) !== editingProduct.currentQuantity) newStock = Number(stockText);
      }

      let res;
      if (editingProduct) {
        res = await fetch(`/api/products/${editingProduct.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.ok && newStock !== null) {
          const adjust = await fetch('/api/stock-movements/adjust', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              productId: editingProduct.id,
              newQuantity: newStock,
              notes: `Stock set to ${newStock} from the Products screen`
            })
          });
          if (!adjust.ok) {
            const data = await adjust.json().catch(() => ({}));
            fetchProducts();
            throw new Error(`Details saved, but the stock could not be set: ${data.error || adjust.status}`);
          }
          // Re-read so the list shows the new stock.
          res = await fetch(`/api/products/${editingProduct.id}`);
        }
      } else {
        // Empty: the server sets it to twice the USD cost.
        if (formData.sellingPriceUsd.trim()) payload.sellingPriceUsd = Number(formData.sellingPriceUsd);
        res = await fetch('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
      
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save product');
      
      if (editingProduct) {
        setProducts(products.map(p => p.id === editingProduct.id ? data : p));
      } else {
        setProducts([...products, data]);
        // ZP-1129: saved as an unpublished draft; stay in the editor with the assistant open.
        if (helpAfterSave.current) {
          helpAfterSave.current = false;
          openEditModal(data);
          setCapture({ open: true, field: null });
          if (isOwner) fetchWebsite();
          return;
        }
      }
      
      setShowModal(false);
      resetForm();
      if (isOwner) fetchWebsite();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Save failed';
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    
    try {
      const res = await fetch(`/api/${hasWebsites ? 'website/edit-product' : 'products'}/${deleteConfirm.id}`, {
        method: 'DELETE'
      });
      
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Delete failed');
      }
      
      setProducts(products.filter(p => p.id !== deleteConfirm.id));
      setDeleteConfirm(null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Delete failed';
      alert(message);
    }
  };

  // "Needs details" is shown to owners only: they are the ones who can fix it.
  const missingFor = (p: Product) => (isOwner ? getMissingProductDetails(p).filter(m => !(hasWebsites && m === 'wholesale price')) : []);
  const needsDetailsCount = isOwner ? products.filter(p => missingFor(p).length > 0).length : 0;

  const websiteOf = (p: Product) => (isOwner ? website.get(p.id) : undefined);
  const matchesWebsiteFilter = (p: Product) => {
    if (!isOwner || websiteFilter === 'all') return true;
    const status = websiteOf(p)?.status;
    if (!status) return false;
    if (websiteFilter === 'published') return status === 'PUBLISHED';
    if (websiteFilter === 'draft') return status !== 'PUBLISHED';
    return status === 'DRAFT';
  };
  const websiteCounts = {
    published: [...website.values()].filter(w => w.status === 'PUBLISHED').length,
    draft: [...website.values()].filter(w => w.status !== 'PUBLISHED').length,
    ready: [...website.values()].filter(w => w.status === 'DRAFT').length,
  };

  const filtered = products.filter(p =>
    (nameOf(p).toLowerCase().includes(search.toLowerCase()) ||
    p.itemNumber?.includes(search)) &&
    (!needsDetailsOnly || missingFor(p).length > 0) &&
    matchesWebsiteFilter(p)
  ).sort((a, b) => a.itemNumber.localeCompare(b.itemNumber, 'en', { numeric: true })); // AUG-2 before AUG-10

  // ─── Bulk website actions (owner) ─────────────────────────────────────────
  const visibleSelected = filtered.filter(p => selected.has(p.id));
  const allVisibleSelected = filtered.length > 0 && visibleSelected.length === filtered.length;
  const toggleSelected = (id: number) =>
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAllVisible = () =>
    setSelected(allVisibleSelected ? new Set() : new Set(filtered.map(p => p.id)));
  const labelFor = (id: number) => {
    const p = products.find(x => x.id === id);
    return p ? `${p.itemNumber} ${nameOf(p)}` : `#${id}`;
  };

  const runBulk = async (body: Record<string, unknown>) => {
    const ids = visibleSelected.map(p => p.id);
    if (!ids.length) return;
    setBulkBusy(true);
    setBulkOutcome(null);
    try {
      const res = await fetch('/api/website/products/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ids }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBulkOutcome({ message: data.error || 'The bulk action failed.', failures: [] });
      } else if (body.action === 'set-category') {
        setBulkOutcome({ message: `Category set on ${data.updated} ${data.updated === 1 ? 'product' : 'products'}.`, failures: [] });
        setSelected(new Set());
      } else {
        type Row = { id: number; ok: boolean; missing?: PublishMissing[]; error?: string };
        const failures = (data.results as Row[])
          .filter(r => !r.ok)
          .map(r => ({ label: labelFor(r.id), reason: r.missing ? describeMissing(r.missing) : r.error || 'Failed' }));
        const verb = body.action === 'publish' ? 'Published' : 'Unpublished';
        setBulkOutcome({ message: `${verb} ${data.succeeded} of ${ids.length}.`, failures });
        setSelected(new Set(failures.length ? (data.results as Row[]).filter(r => !r.ok).map(r => r.id) : []));
      }
    } catch {
      setBulkOutcome({ message: 'The bulk action failed. Check the connection and try again.', failures: [] });
    } finally {
      setBulkBusy(false);
      fetchWebsite();
    }
  };

  const websiteBadge = (p: Product) => {
    const w = websiteOf(p);
    if (!w) return null;
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span
          className={`badge ${WEBSITE_BADGE[w.status]}`}
          title={w.status === 'NOT_READY' ? describeMissing(w.missing) : undefined}
          data-testid="product-website-status"
          data-status={w.status}
        >
          {WEBSITE_STATUS_LABEL[w.status]}
        </span>
        {/* ZP-507: hearts from website visitors (one per phone). */}
        {w.loves > 0 && (
          <span className="text-xs text-slate-500 whitespace-nowrap" title="Website hearts (one per phone)" data-testid="product-website-loves">
            <span aria-hidden="true">♥</span> {w.loves}
            <span className="sr-only"> {w.loves === 1 ? 'heart' : 'hearts'}</span>
          </span>
        )}
      </span>
    );
  };

  const formatCurrency = (val: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val || 0);

  // Wholesale price is optional: show a dash when it has not been set.
  const formatWholesale = (val: number | null) => (val == null ? '—' : formatCurrency(val));

  const needsDetailsBadge = (p: Product) => {
    const missing = missingFor(p);
    if (!missing.length) return null;
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <span
          className="badge badge-warning"
          title={`Missing: ${missing.join(', ')}`}
          data-testid="product-needs-details"
        >
          Needs details
        </span>
        <span className="text-xs text-amber-700" data-testid="product-missing-details">
          {missing.join(', ')}
        </span>
      </span>
    );
  };

  // Owners also get the select checkbox, Website and Actions columns.
  const desktopColumnCount = (isOwner ? 14 : mayEdit ? 12 : 11) - (hasWebsites ? 5 : 0);

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">{hasWebsites ? 'Products' : 'Product / Stock Master'}</h1>
        {mayEdit && !help && (
          hasWebsites ? (
            <Link href="/website/add" className="btn btn-primary" data-testid="add-product">Add Product</Link>
          ) : (
            <button className="btn btn-primary" onClick={openAddModal} data-testid="add-product">
              Add Product
            </button>
          )
        )}
      </div>
      
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search products"
          placeholder="Search products..."
          className="input w-full max-w-md"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        {isOwner && (
          <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={needsDetailsOnly}
              onChange={e => setNeedsDetailsOnly(e.target.checked)}
              data-testid="filter-needs-details"
            />
            Needs details only ({needsDetailsCount})
          </label>
        )}
        {isOwner && (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            Website
            <select
              className="input py-1 w-auto"
              value={websiteFilter}
              onChange={e => setWebsiteFilter(e.target.value as WebsiteFilter)}
              data-testid="filter-website"
            >
              <option value="all">All products</option>
              <option value="published">Published ({websiteCounts.published})</option>
              <option value="draft">Draft ({websiteCounts.draft})</option>
              <option value="ready">Ready to publish ({websiteCounts.ready})</option>
            </select>
          </label>
        )}
      </div>

      {isOwner && visibleSelected.length > 0 && (
        <div className="card p-3 mb-4 flex flex-wrap items-center gap-2" data-testid="bulk-bar">
          <span className="text-sm font-medium mr-1" data-testid="bulk-count">{visibleSelected.length} selected</span>
          <button className="btn btn-sm btn-primary" disabled={bulkBusy} onClick={() => runBulk({ action: 'publish' })} data-testid="bulk-publish">
            Publish
          </button>
          <button className="btn btn-sm btn-secondary" disabled={bulkBusy} onClick={() => runBulk({ action: 'unpublish' })} data-testid="bulk-unpublish">
            Unpublish
          </button>
          <span className="flex items-center gap-2">
            <select
              className="input py-1 w-auto"
              value={bulkCategory}
              onChange={e => setBulkCategory(e.target.value)}
              aria-label="Category for the selected products"
              data-testid="bulk-category"
            >
              <option value="">Set category…</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button
              className="btn btn-sm btn-secondary"
              disabled={bulkBusy || !bulkCategory}
              onClick={() => runBulk({ action: 'set-category', categoryId: Number(bulkCategory) })}
              data-testid="bulk-set-category"
            >
              Apply
            </button>
          </span>
          <button className="btn btn-sm btn-ghost ml-auto" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      <LiveMessage
        tone="done"
        className={`p-3 mb-4 rounded-lg text-sm border ${bulkOutcome?.failures.length ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-brand-olive-50 border-brand-olive-200 text-brand-olive-700'}`}
        data-testid="bulk-outcome"
      >
        {isOwner && bulkOutcome ? (<>
          <div className="flex justify-between gap-2">
            <p className="font-medium">{bulkOutcome.message}</p>
            <button className="text-xs link-btn" onClick={() => setBulkOutcome(null)}>Dismiss</button>
          </div>
          {bulkOutcome.failures.length > 0 && (
            <ul className="mt-1 list-disc pl-5" data-testid="bulk-failures">
              {bulkOutcome.failures.map(f => <li key={f.label}><strong>{f.label}</strong>: {f.reason}</li>)}
            </ul>
          )}
        </>) : null}
      </LiveMessage>

      {loading ? (
        <div className="p-8 text-center text-slate-500">Loading...</div>
      ) : (
        <>
          <div className="card table-container" data-testid="product-table">
          {/* Mobile card list */}
          <div className={`md:hidden space-y-2 p-2 ${hasWebsites ? '-mx-5 -my-3' : ''}`}>
            {isOwner && filtered.length > 0 && (
              <label className="flex items-center gap-2 px-2 text-sm text-slate-600">
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} data-testid="select-all-mobile" />
                Select all shown ({filtered.length})
              </label>
            )}
            {filtered.map((p) => (
              <div
                key={p.id}
                className="list-row relative"
                data-item-number={p.itemNumber}
                onClick={() => mayEdit && edit(p)}
              >
                {isOwner && (
                  // The label gives the checkbox a 44px tap area without moving it.
                  <label className="-m-3 p-3 shrink-0 inline-flex cursor-pointer relative z-10" onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={selected.has(p.id)}
                      onChange={() => toggleSelected(p.id)}
                      aria-label={`Select ${p.itemNumber}`}
                      data-testid="product-select"
                    />
                  </label>
                )}
                {p.imageUrl ? (
                  <ProductPicture src={p.imageUrl} alt={nameOf(p)} size={56} className="rounded-lg shrink-0" />
                ) : (
                  <div className="w-12 h-12 bg-slate-100 rounded-lg flex items-center justify-center text-slate-400 shrink-0">📦</div>
                )}
                <div className="flex-1 min-w-0">
                  <p className={`font-medium text-slate-900 ${hasWebsites ? 'break-words' : 'truncate'}`}>
                    {/* The name is the button; it covers the whole row. The click goes up to the row. */}
                    {mayEdit ? <button type="button" className={`max-w-full text-left after:absolute after:inset-0 after:min-h-11 after:rounded-[inherit] ${hasWebsites ? 'break-words' : 'block truncate'}`}>{nameOf(p)}</button> : nameOf(p)}
                  </p>
                  <p className="text-sm text-slate-500">#{p.itemNumber} · {formatCurrency(p.sellingPriceUsd)}</p>
                  {!hasWebsites && (
                    <p className="text-xs text-slate-500" data-testid="product-wholesale">
                      Wholesale {formatWholesale(p.wholesalePriceUsd)}
                      {p.wholesaleMinQuantity != null && ` · min ${p.wholesaleMinQuantity}`}
                    </p>
                  )}
                  {needsDetailsBadge(p)}
                  {websiteBadge(p) && <div className="mt-1">{websiteBadge(p)}</div>}
                  <span className="sr-only" data-testid="product-selling-price-rmb">{p.sellingPriceRmb}</span>
                  <span className="sr-only" data-testid="product-selling-price-usd">{formatCurrency(p.sellingPriceUsd)}</span>
                  <span className="sr-only" data-testid="product-opening-quantity">{p.openingQuantity}</span>
                </div>
                <span data-testid="product-current-stock" data-stock={p.currentQuantity}>
                  <QuantityPill quantity={p.currentQuantity} />
                </span>
              </div>
            ))}
            {!filtered.length && <div className="text-center text-slate-500 py-8">No products found</div>}
          </div>

          {/* Desktop table. Visibility lives on a wrapper: the `table` class is also
              Tailwind's display:table utility, which overrode `hidden` on the table itself. */}
          <div className="hidden md:block">
          <table className="table w-full">
            <thead>
              <tr>
                {isOwner && (
                  <th className="p-2 w-8">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label="Select all shown products"
                      data-testid="select-all"
                    />
                  </th>
                )}
                <th className="text-left p-2 w-16">Image</th>
                <th className="text-left p-2">Item #</th>
                <th className="text-left p-2">Product Name</th>
                {!hasWebsites && <th className="text-right p-2">Unit Cost (RMB)</th>}
                <th className="text-right p-2">Unit Cost (USD)</th>
                {!hasWebsites && <th className="text-right p-2">Selling (RMB)</th>}
                <th className="text-right p-2">Selling (USD)</th>
                {!hasWebsites && <th className="text-right p-2">Wholesale (USD)</th>}
                {!hasWebsites && <th className="text-right p-2">Wholesale Min Qty</th>}
                {!hasWebsites && <th className="text-right p-2">Opening Qty</th>}
                <th className="text-right p-2">Current Stock</th>
                {isOwner && <th className="text-left p-2">Website</th>}
                {mayEdit && <th className="text-center p-2">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map(p => (
                <tr key={p.id} className="border-t border-slate-200" data-testid="product-row" data-item-number={p.itemNumber}>
                  {isOwner && (
                    <td className="p-2">
                      <input
                        type="checkbox"
                        checked={selected.has(p.id)}
                        onChange={() => toggleSelected(p.id)}
                        aria-label={`Select ${p.itemNumber}`}
                        data-testid="product-select"
                      />
                    </td>
                  )}
                  <td className="p-2">
                    {p.imageUrl ? (
                      <ProductPicture src={p.imageUrl} alt={nameOf(p)} size={48} className="rounded" />
                    ) : (
                      <div className="w-10 h-10 bg-brand-cream-100 rounded flex items-center justify-center text-slate-500 text-xs">
                        No img
                      </div>
                    )}
                  </td>
                  <td className="p-2">{p.itemNumber}</td>
                  <td className="p-2">
                    {nameOf(p)}
                    {needsDetailsBadge(p) && <div className="mt-1">{needsDetailsBadge(p)}</div>}
                  </td>
                  {!hasWebsites && <td className="text-right p-2">{p.unitCostRmb}</td>}
                  <td className="text-right p-2">{formatCurrency(p.unitCostUsd)}</td>
                  {!hasWebsites && <td className="text-right p-2" data-testid="product-selling-price-rmb">{p.sellingPriceRmb}</td>}
                  <td className="text-right p-2" data-testid="product-selling-price-usd">{formatCurrency(p.sellingPriceUsd)}</td>
                  {!hasWebsites && <td className="text-right p-2" data-testid="product-wholesale-price-usd">{formatWholesale(p.wholesalePriceUsd)}</td>}
                  {!hasWebsites && <td className="text-right p-2" data-testid="product-wholesale-min-qty">{p.wholesaleMinQuantity ?? '—'}</td>}
                  {!hasWebsites && <td className="text-right p-2" data-testid="product-opening-quantity">{p.openingQuantity}</td>}
                  <td className="text-right p-2 font-bold" data-testid="product-current-stock" data-stock={p.currentQuantity}>
                    {p.currentQuantity}
                  </td>
                  {isOwner && (
                    <td className="p-2">
                      {websiteBadge(p)}
                      {websiteOf(p)?.status === 'NOT_READY' && (
                        <div className="text-xs text-slate-500 mt-1" data-testid="product-website-missing">
                          {describeMissing(websiteOf(p)!.missing)}
                        </div>
                      )}
                    </td>
                  )}
                  {mayEdit && (
                    <td className="text-center p-2 space-x-1">
                      <button 
                        className="btn btn-sm btn-secondary"
                        onClick={() => edit(p)}
                      >
                        Edit
                      </button>
                      {isOwner && <button 
                        className="btn btn-sm btn-danger"
                        onClick={() => setDeleteConfirm(p)}
                      >
                        Delete
                      </button>}
                    </td>
                  )}
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={desktopColumnCount} className="p-4 text-center text-slate-500">
                    No products found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
          </div>
        </>
      )}

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-brand-ink/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className={`card p-4 sm:p-6 w-full ${editingProduct && isOwner ? 'max-w-2xl' : 'max-w-lg'} max-h-[90vh] overflow-y-auto`}>
            <h2 className="text-xl font-bold mb-4">
              {hasWebsites && editingProduct ? nameOf(editingProduct) : editingProduct ? 'Edit Product' : 'Add Product'}
            </h2>
            
            <LiveMessage tone="error" className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-sm mb-4">{error}</LiveMessage>
            
            {hasWebsites && editingProduct && (
              <div className="flex flex-wrap items-center gap-3">
                <Link href={`/website/products/${editingProduct.id}`} className="btn btn-primary btn-sm">Name, price, stock and photos</Link>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setShowModal(false); resetForm(); }}>Close</button>
              </div>
            )}
            {!hasWebsites && <form onSubmit={handleSubmit} className="space-y-4">
              {/* Image Upload */}
              <div>
                <label className="label">Product Image</label>
                <div className="flex items-start gap-4">
                  <div className="w-32 h-32 bg-slate-100 rounded-lg overflow-hidden flex items-center justify-center shrink-0">
                    {imagePreview ? (
                      <ProductPicture
                        src={imagePreview}
                        alt="Preview"
                        size={128}
                        className="w-full h-full"
                        testId="product-form-image-preview"
                      />
                    ) : (
                      <span className="text-slate-500 text-xs text-center">No image</span>
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <input
                      type="file"
                      aria-label="Upload image"
                      accept="image/*"
                      ref={fileInputRef}
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary w-full"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      {uploading ? 'Uploading...' : imagePreview ? 'Replace Image' : 'Upload Image'}
                    </button>
                    {imagePreview && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost w-full text-rose-700"
                        onClick={removeImage}
                      >
                        Remove Image
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="product-form-item-number" className="label">Item Number</label>
                <input id="product-form-item-number" 
                  type="text"
                  className="input w-full" 
                  value={formData.itemNumber} 
                  onChange={e => setFormData(prev => ({ ...prev, itemNumber: e.target.value }))} 
                  required 
                  disabled={!!editingProduct}
                  data-testid="product-form-item-number"
                />
              </div>
              
              <div>
                <label htmlFor="product-form-name" className="label">Product Name</label>
                <input id="product-form-name" 
                  type="text"
                  className="input w-full" 
                  value={formData.productName} 
                  onChange={e => setFormData(prev => ({ ...prev, productName: e.target.value }))} 
                  required 
                  data-testid="product-form-name"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="product-form-cost-rmb" className="label">Unit Cost (RMB)</label>
                  <input id="product-form-cost-rmb" 
                    type="number" 
                    step="0.01"
                    className="input w-full" 
                    value={formData.unitCostRmb} 
                    onChange={e => setFormData(prev => ({ ...prev, unitCostRmb: e.target.value }))} 
                    data-testid="product-form-cost-rmb"
                  />
                </div>
                <div>
                  <label htmlFor="product-form-cost-usd" className="label">Unit Cost (USD)</label>
                  <input id="product-form-cost-usd" 
                    type="number" 
                    step="0.01"
                    className="input w-full" 
                    value={formData.unitCostUsd} 
                    onChange={e => setFormData(prev => ({ ...prev, unitCostUsd: e.target.value }))} 
                    required={!formData.unitCostRmb.trim()}
                    data-testid="product-form-cost-usd"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500 -mt-2">Enter the cost in USD, in RMB, or both.</p>
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label" htmlFor="product-form-wholesale-price">Wholesale Price (USD)</label>
                  <input
                    id="product-form-wholesale-price"
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="Not set"
                    className="input w-full"
                    value={formData.wholesalePriceUsd}
                    onChange={e => setFormData(prev => ({ ...prev, wholesalePriceUsd: e.target.value }))}
                    data-testid="product-form-wholesale-price"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="product-form-wholesale-min-qty">Wholesale Min Qty</label>
                  <input
                    id="product-form-wholesale-min-qty"
                    type="number"
                    step="1"
                    min="1"
                    inputMode="numeric"
                    placeholder="Not set"
                    className="input w-full"
                    value={formData.wholesaleMinQuantity}
                    onChange={e => setFormData(prev => ({ ...prev, wholesaleMinQuantity: e.target.value }))}
                    data-testid="product-form-wholesale-min-qty"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500 -mt-2">
                Leave empty if not set yet. The wholesale price applies from the minimum quantity up.
              </p>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label" htmlFor="product-form-retail-price">Retail Price (USD)</label>
                    <input
                      id="product-form-retail-price"
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      className="input w-full"
                      value={formData.sellingPriceUsd}
                      onChange={e => setFormData(prev => ({ ...prev, sellingPriceUsd: e.target.value }))}
                      placeholder={editingProduct ? undefined : 'Twice the USD cost'}
                      data-testid="product-form-retail-price"
                    />
                  </div>
                  {editingProduct ? <div>
                    <label className="label" htmlFor="product-form-stock">Stock on hand</label>
                    <input
                      id="product-form-stock"
                      type="number"
                      step="1"
                      min="0"
                      inputMode="numeric"
                      className="input w-full"
                      value={formData.currentQuantity}
                      onChange={e => setFormData(prev => ({ ...prev, currentQuantity: e.target.value }))}
                      data-testid="product-form-stock"
                    />
                  </div> : <div>
                    <label htmlFor="product-form-opening-qty" className="label">Opening Quantity</label>
                    <input id="product-form-opening-qty"
                      type="number"
                      step="1"
                      min="0"
                      inputMode="numeric"
                      className="input w-full"
                      value={formData.openingQuantity}
                      onChange={e => setFormData(prev => ({ ...prev, openingQuantity: e.target.value }))}
                      required
                      data-testid="product-form-opening-qty"
                    />
                  </div>}
                </div>
              {editingProduct && (
                <p className="text-xs text-slate-500 -mt-2">
                  Changing stock on hand records a stock adjustment in the stock ledger.
                </p>
              )}

<div>
                <label htmlFor="product-form-notes" className="label">Notes</label>
                <textarea id="product-form-notes" 
                  className="input w-full" 
                  value={formData.notes} 
                  onChange={e => setFormData(prev => ({ ...prev, notes: e.target.value }))} 
                  data-testid="product-form-notes"
                />
              </div>
              
              <div className="flex justify-end space-x-2 mt-6">
                <button 
                  type="button" 
                  className="btn btn-ghost" 
                  onClick={() => { setShowModal(false); resetForm(); }}
                  disabled={saving}
                >
                  Cancel
                </button>
                {!editingProduct && isOwner && (
                  <button
                    type="submit"
                    className="btn btn-secondary"
                    disabled={saving || uploading}
                    onClick={() => { helpAfterSave.current = true; }}
                    data-testid="product-form-save-and-help"
                  >
                    Save draft and help me complete it
                  </button>
                )}
                <button 
                  type="submit" 
                  className="btn btn-primary" 
                  disabled={saving || uploading}
                  onClick={() => { helpAfterSave.current = false; }}
                  data-testid="product-form-submit"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>}

            {/* ZP-1129: the capture conversation, owner only, for saved products (a new product is saved as an unpublished draft first). */}
            {editingProduct && isOwner && (
              <div className="mt-6">
                <ProductCapture
                  key={`${editingProduct.id}-${capture.open}-${capture.field ?? ''}`}
                  productId={editingProduct.id}
                  startOpen={capture.open}
                  focusField={capture.field}
                  onFactsChanged={() => setFactsVersion(v => v + 1)}
                />
              </div>
            )}

            {/* ZP-483: website tools, owner only, for saved products. Saved on their own. */}
            {editingProduct && isOwner && (
              <div className="mt-6">
                <WebsiteSection
                  key={`${editingProduct.id}-${factsVersion}`}
                  productId={editingProduct.id}
                  retailPriceUsd={Number(formData.sellingPriceUsd || 0)}
                  onPictureChange={followWebsitePicture}
                  onStatusChange={fetchWebsite}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-brand-ink/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="card p-6 w-full max-w-md shadow-2xl">
            <h2 className="text-2xl mb-4 text-rose-700">Delete Product?</h2>
            <p className="text-slate-700 mb-4">
              Are you sure you want to delete <strong>{nameOf(deleteConfirm)}</strong> (Item #{deleteConfirm.itemNumber})?
            </p>
            <p className="text-sm text-slate-500 mb-6">
              This action cannot be undone. {hasWebsites ? 'A product that has been sold stays in your records and cannot be deleted.' : 'Stock movements and sales referencing this product may be affected.'}
            </p>
            <div className="flex justify-end space-x-2">
              <button 
                className="btn btn-ghost" 
                onClick={() => setDeleteConfirm(null)}
              >
                Cancel
              </button>
              <button 
                className="btn btn-danger" 
                onClick={handleDelete}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
