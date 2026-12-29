// ZP-1155: the shapes the money screens read from the API, defined once. Daily Log, Debtors, Creditors and Reports
// use these instead of `any`. Only the fields the screens show are listed; the API may send more.
import type { ReportSale } from './report-totals';
import { DEBT_TX } from './sales-ledger';
import type { CashDayRecord, ClosingDayRecord } from './day-records';

/** A row of GET /api/products. */
export interface ProductRow {
  id: number;
  itemNumber: string;
  productName: string;
  currentQuantity: number;
  openingQuantity?: number;
  sellingPriceUsd: number;
  sellingPriceRmb?: number | null;
  unitCostUsd?: number | null;
  unitCostRmb?: number | null;
  wholesalePriceUsd?: number | null;
  wholesaleMinQuantity?: number | null;
}

/** A row of GET /api/debtors: one customer's credit account. */
export interface DebtorAccount {
  id: number;
  customerName: string;
  phoneNumber?: string | null;
  outstandingBalance: number;
  status?: string;
  /** ZP-1150: sales linked to this account carry different phone numbers. */
  reviewIdentity?: boolean;
}

/** A row of GET /api/creditors: one supplier account. */
export interface CreditorAccount {
  id: number;
  creditorName: string;
  phoneNumber?: string | null;
  description?: string | null;
  outstandingBalance: number;
  status?: string;
}

/** A row of GET /api/expenses?date= */
export interface ExpenseRow {
  id: number;
  category: string;
  description: string;
  paidTo?: string | null;
  paymentMethod: string;
  amount: number;
}

/** A row of GET /api/stock-movements?productId= */
export interface StockMovementRow {
  id: number;
  movementDate: string;
  movementType: string;
  quantity: number;
  closingBalance: number;
  /** The sale this movement belongs to, and its receipt number when one was entered. */
  saleId?: number | null;
  receipt?: string | null;
  notes?: string | null;
}

export type ReportType = 'products' | 'sales' | 'expenses' | 'cash' | 'debtors' | 'creditors' | 'closing' | 'ledger';
export const REPORT_TYPES: readonly ReportType[] = ['products', 'sales', 'expenses', 'cash', 'debtors', 'creditors', 'closing', 'ledger'];
/** Reports that are for one shop day. */
export const DATED_REPORTS: readonly ReportType[] = ['sales', 'expenses', 'cash', 'closing'];

/** One loaded report: which report it is, and its typed body. */
export type ReportResult =
  | { type: 'products'; rows: ProductRow[] }
  | { type: 'sales'; rows: ReportSale[] }
  | { type: 'expenses'; rows: ExpenseRow[] }
  | { type: 'cash'; record: CashDayRecord }
  | { type: 'debtors'; rows: DebtorAccount[] }
  | { type: 'creditors'; rows: CreditorAccount[] }
  | { type: 'closing'; record: ClosingDayRecord }
  | { type: 'ledger'; rows: StockMovementRow[] };

/** By item number, counting numbers as numbers: 2 comes before 10. */
export function byItemNumber<T extends { itemNumber: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.itemNumber.localeCompare(b.itemNumber, 'en', { numeric: true }));
}

/** The words for an account's status, never the stored code. */
export function accountStatus(status: string | undefined): string {
  return status === 'PAID' ? 'Paid' : status === 'PART_PAID' ? 'Part paid' : 'Owing';
}

/** One line of a customer's credit account (GET /api/debtors/:id). */
export interface DebtorEntry {
  id: number;
  transactionDate: string;
  transactionType: string;
  amount: number;
  referenceId?: number | null;
  notes?: string | null;
  createdBy?: string | null;
}

/** An account entry in words, and whether it adds to what the customer owes (+) or takes off it (−). */
export function debtorEntryWords(entry: Pick<DebtorEntry, 'transactionType' | 'referenceId'>): { words: string; sign: '+' | '−' } {
  const sale = entry.referenceId ? ` (Sale ${entry.referenceId})` : '';
  switch (entry.transactionType) {
    case 'PAYMENT': return { words: 'Payment received', sign: '−' };
    case 'CREDIT_SALE': return { words: `Bought on credit${sale}`, sign: '+' };
    case DEBT_TX.REFUND: return { words: `Refund taken off${sale}`, sign: '−' };
    case DEBT_TX.REFUND_VOIDED: return { words: `Refund corrected, owed again${sale}`, sign: '+' };
    case DEBT_TX.CANCELLED: return { words: `Sale cancelled${sale}`, sign: '−' };
    default: return { words: 'Account change', sign: '+' };
  }
}

/** The body is a JSON array. Throws `message` otherwise. */
export function asList<T>(message: string) {
  return (body: unknown): T[] => {
    if (!Array.isArray(body)) throw new Error(message);
    return body as T[];
  };
}

/**
 * Turn an API body into the typed report. A list report must be a list and a day report an object; anything else
 * throws `<Report> report unavailable` so the screen shows an error instead of an empty table or $0.00 figures.
 */
export function toReportResult(type: ReportType, body: unknown): ReportResult {
  const unavailable = `${type[0].toUpperCase()}${type.slice(1)} report unavailable`;
  if (type === 'cash' || type === 'closing') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(unavailable);
    return type === 'cash' ? { type, record: body as CashDayRecord } : { type, record: body as ClosingDayRecord };
  }
  const rows = asList<never>(unavailable)(body);
  switch (type) {
    case 'products': return { type, rows };
    case 'sales': return { type, rows };
    case 'expenses': return { type, rows };
    case 'debtors': return { type, rows };
    case 'creditors': return { type, rows };
    case 'ledger': return { type, rows };
  }
}

/** The URL of a report, for the selected day or product. */
export function reportUrl(type: ReportType, day: string, productId: string): string {
  switch (type) {
    case 'products': return '/api/products';
    case 'sales': return `/api/sales?date=${day}`;
    case 'expenses': return `/api/expenses?date=${day}`;
    case 'cash': return `/api/cash?date=${day}`;
    case 'debtors': return '/api/debtors';
    case 'creditors': return '/api/creditors';
    case 'closing': return `/api/closing?date=${day}`;
    case 'ledger': return `/api/stock-movements?productId=${productId}`;
  }
}
