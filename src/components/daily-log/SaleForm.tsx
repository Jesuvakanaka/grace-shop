'use client';

import React, { useRef, useState } from 'react';
import { EMPTY_SALE, saleOptionKey, salePayload, type SaleForm as SaleFields, type SalePaymentType } from '@/lib/daily-log-payloads';
import type { DebtorAccount, ProductRow } from '@/lib/report-records';
import type { LogFormProps } from './types';

export function SaleForm({ products, debtors, submit, onInvalid, submitting, hidden }: LogFormProps & { products: ProductRow[]; debtors: DebtorAccount[] }) {
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const [form, setForm] = useState<SaleFields>(EMPTY_SALE);
  const set = <K extends keyof SaleFields>(k: K, v: SaleFields[K]) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const req = salePayload(form, products, new Date());
    if ('invalid' in req) return onInvalid(req.invalid);
    const payload = JSON.stringify(form);
    if (retry.current?.payload !== payload) retry.current = { payload, key: crypto.randomUUID() };
    req.body.requestKey = retry.current.key;
    // The payment type stays as chosen for the next sale, as before.
    if (await submit(req)) {
      retry.current = null;
      setForm((f) => ({ ...EMPTY_SALE, paymentType: f.paymentType }));
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid="daily-log-sale-form" hidden={hidden}>
      <h2 className="text-xl font-semibold text-slate-900">Record a New Sale</h2>
      <div>
        <label htmlFor="sale-product-select" className="label">Select Product</label>
        <select id="sale-product-select"
          className="input w-full"
          value={form.productId}
          onChange={e => set('productId', e.target.value)}
          required
          data-testid="sale-product-select"
        >
          <option value="">-- Choose Product --</option>
          {products.map(p => (
            <option key={saleOptionKey(p)} value={saleOptionKey(p)}>
              {p.itemNumber} - {p.productName} {p.variantId && '· $' + p.sellingPriceUsd.toFixed(2)} (Stock: {p.currentQuantity})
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
