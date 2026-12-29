'use client';
// ZP-1691: what a customer bought on credit and paid, newest first, so a payment can be checked without the database.
import { Sheet } from '@/components/ui/Sheet';
import { useLatestRecord } from '@/components/useLatestRecord';
import { requestJson } from '@/lib/latest-request';
import { asRecord, formatUsd } from '@/lib/day-records';
import { debtorEntryWords, type DebtorAccount, type DebtorEntry } from '@/lib/report-records';

const FAILED = 'History unavailable. Check the connection and try again.';
type Account = DebtorAccount & { transactions: DebtorEntry[] };
const loadHistory = (id: string, signal: AbortSignal) =>
  requestJson<Account>(`/api/debtors/${id}`, { signal, fallback: FAILED, parse: asRecord<Account>(FAILED) });

export function DebtorHistory({ debtor, onClose }: { debtor: DebtorAccount; onClose: () => void }) {
  const history = useLatestRecord<Account>(String(debtor.id), loadHistory, FAILED);
  const account = history.record;
  return (
    <Sheet open onClose={onClose} title={`${debtor.customerName}: history`}>
      <div data-testid="debtor-history">
        <p className="text-sm text-slate-600 mb-3">{debtor.phoneNumber || 'No phone'} · Owes {formatUsd((account ?? debtor).outstandingBalance)}</p>
        {history.loading && <p className="text-slate-600">Loading history…</p>}
        {history.error && <p role="alert" className="text-rose-700">{history.error} <button type="button" className="btn btn-sm" onClick={history.reload}>Retry</button></p>}
        {account && !account.transactions.length && <p className="text-slate-600">Nothing recorded yet.</p>}
        {account && account.transactions.length > 0 && (
          <ul className="divide-y divide-slate-200">
            {account.transactions.map((t) => {
              const { words, sign } = debtorEntryWords(t);
              return (
                <li key={t.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-slate-900">{words}</p>
                    <p className="text-sm text-slate-600">{new Date(t.transactionDate).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{t.createdBy ? ` · ${t.createdBy}` : ''}</p>
                    {t.notes && <p className="text-sm text-slate-600">{t.notes}</p>}
                  </div>
                  <span className="font-mono font-bold text-slate-900 whitespace-nowrap">{sign}{formatUsd(Math.abs(t.amount))}</span>
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" className="btn btn-secondary w-full mt-4" onClick={onClose}>Close</button>
      </div>
    </Sheet>
  );
}
