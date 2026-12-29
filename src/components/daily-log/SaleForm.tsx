'use client';

import React, { useState } from 'react';
import { EMPTY_SALE, matchingProducts, salePayload, saleTotal, type SaleForm as SaleFields, type SalePaymentType } from '@/lib/daily-log-payloads';
import { formatUsd } from '@/lib/day-records';
import type { DebtorAccount, ProductRow } from '@/lib/report-records';
import type { LogFormProps } from './types';

export function SaleForm({ products, debtors, submit, onInvalid, submitting, hidden }: LogFormProps & { products: ProductRow[]; debtors: DebtorAccount[] }) {
  const [form, setForm] = useState<SaleFields>(EMPTY_SALE);
  const set = <K extends keyof SaleFields>(k: K, v: SaleFields[K]) => setForm((f) => ({ ...f, [k]: v }));

  const [search, setSearch] = useState('');
  const shown = matchingProducts(products, search, form.productId);
  const chosen = products.find(p => String(p.id) === form.productId);
  const sum = chosen ? saleTotal(chosen, form.quantity) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const req = salePayload(form, products, new Date());
    if ('invalid' in req) return onInvalid(req.invalid);
    // The payment type stays as chosen for the next sale, as before.
    if (await submit(req)) {
      setForm((f) => ({ ...EMPTY_SALE, paymentType: f.paymentType }));
      setSearch('');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid="daily-log-sale-form" hidden={hidden}>
      <h2 className="text-xl font-semibold text-slate-900">Record a New Sale</h2>
      <div>
        <label htmlFor="sale-product-search" className="label">Find Product</label>
        <input id="sale-product-search"
          type="search"
          className="input w-full mb-3"
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
          placeholder="Item number or name"
          autoComplete="off"
          data-testid="sale-product-search"
        />
        <label htmlFor="sale-product-select" className="label">Select Product</label>
        <select id="sale-product-select"
          className="input w-full"
          value={form.productId}
          onChange={e => set('productId', e.target.value)}
          required
          data-testid="sale-product-select"
        >
          <option value="">{search.trim() ? `-- Choose from ${shown.length} found --` : '-- Choose Product --'}</option>
          {shown.map(p => (
            <option key={p.id} value={p.id}>
              {p.itemNumber} - {p.productName} (Stock: {p.currentQuantity})
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="sale-quantity-input" className="label">Quantity</label>
          <input id="sale-quantity-input"
            type="number"
            min="1"
            className="input w-full"
            value={form.quantity}
            onChange={e => set('quantity', e.target.value)}
            required
            data-testid="sale-quantity-input"
          />
        </div>
        <div>
          <label htmlFor="sale-payment-type" className="label">Payment Type</label>
          <select id="sale-payment-type"
            className="input w-full"
            value={form.paymentType}
            onChange={e => set('paymentType', e.target.value as SalePaymentType)}
            data-testid="sale-payment-type"
          >
            <option value="CASH">CASH</option>
            <option value="CREDIT">CREDIT</option>
          </select>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-brand-cream-100 p-3" aria-live="polite" data-testid="sale-total">
        {!chosen ? <span className="text-sm text-slate-600">Choose a product to see the total.</span>
          : !(chosen.sellingPriceUsd > 0) ? <span className="text-sm text-rose-700">This product has no retail price yet. The owner can set it on the Products screen.</span>
          : !sum ? <span className="text-sm text-slate-600">{formatUsd(chosen.sellingPriceUsd)} each. Enter the number of pieces.</span>
          : <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-slate-600">{sum.quantity} × {formatUsd(sum.price)}</span>
              <span className="text-xl font-bold font-mono text-slate-900">{formatUsd(sum.total)}</span>
            </div>}
      </div>

      {form.paymentType === 'CREDIT' && (
        <div className="space-y-4 border-l-2 border-amber-500 pl-4">
          <label className="label" htmlFor="credit-account">Credit account</label>
          <select className="input w-full" id="credit-account" required value={form.account}
            onChange={e => set('account', e.target.value)}>
            <option value="">Choose customer</option>
            <option value="new">Create a new account</option>
            {debtors.map(d => <option key={d.id} value={d.id}>#{d.id} · {d.customerName} · {d.phoneNumber || 'No phone'} · Owes ${Number(d.outstandingBalance).toFixed(2)}</option>)}
          </select>
          {form.account === 'new' && <>
            <div>
              <label htmlFor="sale-customer-name" className="label">Customer Name</label>
              <input id="sale-customer-name"
                type="text"
                className="input w-full"
                value={form.customerName}
                onChange={e => set('customerName', e.target.value)}
                required
                placeholder="Enter customer name"
                data-testid="sale-customer-name"
              />
            </div>
            <div>
              <label htmlFor="sale-customer-phone" className="label">Customer Phone</label>
              <input id="sale-customer-phone"
                type="text"
                className="input w-full"
                value={form.customerPhone}
                onChange={e => set('customerPhone', e.target.value)}
                placeholder="e.g. 1234567890"
              />
            </div>
          </>}
        </div>
      )}

      <div>
        <label className="label" htmlFor="sale-receipt">Receipt number (optional, never recorded twice)</label>
        <input
          id="sale-receipt"
          className="input w-full"
          value={form.receipt}
          onChange={e => set('receipt', e.target.value)}
          placeholder="e.g. 0042"
          data-testid="sale-receipt"
        />
      </div>

      <div>
        <label htmlFor="sale-notes" className="label">Notes</label>
        <textarea id="sale-notes"
          className="input w-full"
          value={form.notes}
          onChange={e => set('notes', e.target.value)}
          placeholder="Optional notes"
        />
      </div>

      <button type="submit" disabled={submitting} className="btn btn-primary w-full" data-testid="sale-submit">
        {submitting ? 'Recording Sale...' : 'Submit Sale'}
      </button>
    </form>
  );
}
