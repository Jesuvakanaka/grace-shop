'use client';
// A payment received from a customer (debtor) or made to a supplier (creditor). One form, two kinds: the ids and
// test ids are the ones each form had before the split.
import React, { useRef, useState } from 'react';
import { EMPTY_PAYMENT, paymentPayload, type AccountKind, type AccountPaymentForm as PaymentFields } from '@/lib/daily-log-payloads';
import type { LogFormProps } from './types';

export interface AccountOption {
  id: number;
  label: string;
}

const TEXT: Record<AccountKind, { title: string; select: string; choose: string; button: string }> = {
  debtor: { title: 'Record Debtor Payment Received', select: 'Select Debtor', choose: '-- Choose Debtor Customer --', button: 'Receive Payment' },
  creditor: { title: 'Record Creditor Payment Made', select: 'Select Creditor', choose: '-- Choose Supplier Creditor --', button: 'Make Payment' },
};

export function AccountPaymentForm({ kind, accounts, submit, onInvalid, submitting, hidden }: LogFormProps & { kind: AccountKind; accounts: AccountOption[] }) {
  const cashKey = useRef('')
  const [form, setForm] = useState<PaymentFields>(EMPTY_PAYMENT);
  const set = <K extends keyof PaymentFields>(k: K, v: PaymentFields[K]) => setForm((f) => ({ ...f, [k]: v }));
  const text = TEXT[kind];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const req = paymentPayload(kind, form);
    if ('invalid' in req) return onInvalid(req.invalid);
    if (kind === 'debtor') {
      cashKey.current ||= crypto.randomUUID()
      req.body.cashRequestKey = cashKey.current
    }
    if (await submit(req)) {
      cashKey.current = ''
      setForm(EMPTY_PAYMENT)
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid={`${kind}-payment-form`} hidden={hidden}>
      <h2 className="text-xl font-semibold text-slate-900">{text.title}</h2>
      {kind === 'debtor' && <p className="text-sm">Cash till only. <a href="/debtors" className="underline">View customer payment options</a></p>}
      <div>
        <label htmlFor={`select-${kind}`} className="label">{text.select}</label>
        <select id={`select-${kind}`}
          className="input w-full"
          value={form.accountId}
          onChange={e => set('accountId', e.target.value)}
          required
        >
          <option value="">{text.choose}</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={`${kind}-payment-amount`} className="label">Payment Amount (USD)</label>
        <input id={`${kind}-payment-amount`}
          type="number"
          step="0.01"
          className="input w-full"
          value={form.amount}
          onChange={e => set('amount', e.target.value)}
          required
          data-testid={`${kind}-payment-amount`}
        />
      </div>
      <div>
        <label htmlFor={`${kind}-payment-notes`} className="label">Notes</label>
        <textarea id={`${kind}-payment-notes`}
          className="input w-full"
          value={form.notes}
          onChange={e => set('notes', e.target.value)}
        />
      </div>
      <button type="submit" disabled={submitting} className="btn btn-primary w-full" data-testid={`${kind}-submit`}>
        {submitting ? 'Recording Payment...' : text.button}
      </button>
    </form>
  );
}
