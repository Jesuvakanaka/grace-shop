// ZP-1155: what each Daily Log form sends. Pure, so the four submissions are tested without a browser. The server
// still decides everything that matters (the day, stock, the account balance); these only shape the request.
import type { ProductRow } from './report-records';

/** One request a Daily Log form makes. */
export interface LogSubmission {
  url: string;
  body: Record<string, unknown>;
  /** Shown when the request succeeds. */
  success: string;
  /** Shown when the server gives no reason. */
  fallback: string;
}

export type SalePaymentType = 'CASH' | 'CREDIT';

export interface SaleForm {
  productId: string;
  quantity: string;
  paymentType: SalePaymentType;
  /** For a credit sale: a debtor id, or 'new' for a new account. */
  account: string;
  customerName: string;
  customerPhone: string;
  notes: string;
  receipt: string;
}

export const EMPTY_SALE: SaleForm = { productId: '', quantity: '1', paymentType: 'CASH', account: '', customerName: '', customerPhone: '', notes: '', receipt: '' };

export function saleOptionKey(product: ProductRow) {
  return product.variantId ? product.id + ':' + product.variantId : String(product.id);
}

/** The sale to post, or a reason it cannot be posted. The price is the product's USD selling price. */
export function salePayload(form: SaleForm, products: ProductRow[], now: Date): LogSubmission | { invalid: string } {
  const prod = products.find((p) => saleOptionKey(p) === form.productId);
  if (!prod) return { invalid: 'Please select a product' };
  const quantity = Number(form.quantity);
  const totalAmount = prod.sellingPriceUsd * quantity;
  const isCredit = form.paymentType === 'CREDIT';
  return {
    url: '/api/sales',
    success: 'Sale recorded successfully!',
    fallback: 'Failed to submit sale',
    body: {
      saleDate: now,
      paymentType: form.paymentType,
      ...(isCredit && (form.account === 'new' ? { newDebtor: true } : { debtorId: Number(form.account) })),
      customerName: isCredit ? form.customerName : (form.customerName || null),
      customerPhone: form.customerPhone || null,
      cashAmount: isCredit ? 0 : totalAmount,
      creditAmount: isCredit ? totalAmount : 0,
      notes: form.notes || null,
      receiptRef: form.receipt.trim() || null,
      items: [{ productId: prod.id, ...(prod.variantId && { variantId: prod.variantId }), quantity, unitPrice: prod.sellingPriceUsd }],
    },
  };
}

export const EXPENSE_CATEGORIES = ['Transport', 'Logistics', 'Utilities', 'Rent', 'Supplies', 'Salary', 'Other'] as const;
export type ExpensePaymentMethod = 'CASH' | 'BANK';

export interface ExpenseForm {
  category: string;
  amount: string;
  paidTo: string;
  description: string;
  paymentMethod: ExpensePaymentMethod;
  notes: string;
}

export const EMPTY_EXPENSE: ExpenseForm = { category: 'Transport', amount: '', paidTo: '', description: '', paymentMethod: 'CASH', notes: '' };

export function expensePayload(form: ExpenseForm, now: Date): LogSubmission {
  return {
    url: '/api/expenses',
    success: 'Expense recorded successfully!',
    fallback: 'Failed to submit expense',
    body: {
      expenseDate: now,
      category: form.category,
      description: form.description,
      amount: Number(form.amount),
      paymentMethod: form.paymentMethod,
      paidTo: form.paidTo || null,
      notes: form.notes || null,
    },
  };
}

/** A payment received from a customer (debtor) or made to a supplier (creditor). */
export type AccountKind = 'debtor' | 'creditor';

export interface AccountPaymentForm {
  accountId: string;
  amount: string;
  notes: string;
}

export const EMPTY_PAYMENT: AccountPaymentForm = { accountId: '', amount: '', notes: '' };

export function paymentPayload(kind: AccountKind, form: AccountPaymentForm): LogSubmission | { invalid: string } {
  if (!form.accountId) return { invalid: kind === 'debtor' ? 'Please select a debtor' : 'Please select a creditor' };
  return {
    url: `/api/${kind === 'debtor' ? 'debtors' : 'creditors'}/${form.accountId}/payment`,
    success: kind === 'debtor' ? 'Debtor payment received successfully!' : 'Creditor payment made successfully!',
    fallback: kind === 'debtor' ? 'Failed to record debtor payment' : 'Failed to record creditor payment',
    body: { amount: Number(form.amount), notes: form.notes || null },
  };
}
