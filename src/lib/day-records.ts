// ZP-1153 / ZP-1155: what GET /api/cash and GET /api/closing answer for one shop day. Defined once, used by the Cash,
// Closing and Reports screens. Amounts are USD. A count that was never entered is null (ZP-1147: zero is a count).

/** GET /api/cash?date=YYYY-MM-DD */
export interface CashDayRecord {
  openingCash?: number;
  cashSales?: number;
  debtorPaymentsReceived?: number;
  otherCashIn?: number;
  expensesPaid?: number;
  refundOut?: number;
  refundRestored?: number;
  creditorPaymentsMade?: number;
  expectedClosingCash?: number;
  actualCountedCash?: number | null;
  variance?: number | null;
  notes?: string | null;
}

/** GET /api/closing?date=YYYY-MM-DD, and what saving a draft or closing the day answers. */
export interface ClosingDayRecord {
  id?: number;
  status?: 'DRAFT' | 'CLOSED' | string;
  /** The figures the draft was reviewed against; sent back with the draft so a change in between is caught (409). */
  reviewed?: unknown;
  updatedAt?: string;
  openingCash?: number;
  totalCashSales?: number;
  totalCreditSales?: number;
  cashExpenses?: number;
  debtorPaymentsReceived?: number;
  refundOut?: number;
  refundRestored?: number;
  otherCashIn?: number;
  creditorPaymentsMade?: number;
  totalItemsSold?: number;
  expectedClosingCash?: number;
  actualCountedCash?: number | null;
  cashVariance?: number | null;
  /** The count saved with the draft before the expected cash moved: it has to be counted again (ZP-1686). */
  staleCount?: number | null;
  closedBy?: string | null;
  stockNotes?: string | null;
  signOffName?: string | null;
  closingNotes?: string | null;
  /** One line for the owner about a day that is not 24 hours (the Harare switch day). */
  dayNote?: string | null;
}

/** The body is a JSON object (not an array, not null). Throws `message` otherwise. */
export function asRecord<T extends object>(message: string) {
  return (body: unknown): T => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(message);
    return body as T;
  };
}

/** USD for the owner; a missing amount shows as $0.00. */
export function formatUsd(val: number | null | undefined): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(val || 0);
}
