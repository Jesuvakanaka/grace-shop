'use client';

import React, { useState } from 'react';
import { EMPTY_EXPENSE, EXPENSE_CATEGORIES, expensePayload, type ExpenseForm as ExpenseFields, type ExpensePaymentMethod } from '@/lib/daily-log-payloads';
import type { LogFormProps } from './types';

export function ExpenseForm({ submit, submitting, hidden }: LogFormProps) {
  const [form, setForm] = useState<ExpenseFields>(EMPTY_EXPENSE);
  const set = <K extends keyof ExpenseFields>(k: K, v: ExpenseFields[K]) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // The category and payment method stay as chosen for the next expense, as before.
    if (await submit(expensePayload(form, new Date()))) setForm((f) => ({ ...EMPTY_EXPENSE, category: f.category, paymentMethod: f.paymentMethod }));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid="expense-form" hidden={hidden}>
      <h2 className="text-xl font-semibold text-slate-900">Record a Business Expense</h2>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="expense-category" className="label">Category</label>
          <select id="expense-category"
            className="input w-full"
            value={form.category}
            onChange={e => set('category', e.target.value)}
            data-testid="expense-category"
          >
            {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="expense-amount" className="label">Amount (USD)</label>
          <input id="expense-amount"
            type="number"
            step="0.01"
            className="input w-full"
            value={form.amount}
            onChange={e => set('amount', e.target.value)}
            required
            data-testid="expense-amount"
          />
        </div>
      </div>
      <div>
        <label htmlFor="expense-paid-to" className="label">Paid To</label>
        <input id="expense-paid-to"
          type="text"
          className="input w-full"
          value={form.paidTo}
          onChange={e => set('paidTo', e.target.value)}
          placeholder="Vendor or recipient"
        />
      </div>
      <div>
        <label htmlFor="expense-description" className="label">Description</label>
        <input id="expense-description"
          type="text"
          className="input w-full"
          value={form.description}
          onChange={e => set('description', e.target.value)}
          required
          placeholder="Clear reason for expense"
        />
      </div>
      <div>
        <label htmlFor="expense-payment-method" className="label">Payment Method</label>
        <select id="expense-payment-method"
          className="input w-full"
          value={form.paymentMethod}
          onChange={e => set('paymentMethod', e.target.value as ExpensePaymentMethod)}
        >
          <option value="CASH">CASH</option>
          <option value="BANK">BANK</option>
        </select>
      </div>
      <button type="submit" disabled={submitting} className="btn btn-primary w-full" data-testid="expense-submit">
        {submitting ? 'Recording Expense...' : 'Submit Expense'}
      </button>
    </form>
  );
}
