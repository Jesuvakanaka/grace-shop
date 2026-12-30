'use client';

// ZP-1667: what the owner agrees to, and what it costs, before it starts. The words come from the server, and what was on the
// screen goes back with the yes.
import { useAuth } from '@/components/AuthProvider';
import type { Agreement } from '@/lib/plans/agreement';

export function AgreeTo({ agreement: a, busy, onAgree, what }: { agreement: Agreement; busy: boolean; onAgree: () => void; what: string }) {
  const { isTheOwner } = useAuth();
  return (
    <div className="flex flex-col gap-3 text-sm text-slate-700" data-testid="agree-to">
      <p className="m-0 rounded-lg bg-brand-olive-50 px-3 py-2 font-medium text-slate-900" data-testid="agree-price">{a.price}</p>
      <ul className="m-0 flex list-disc flex-col gap-2 pl-5">{a.points.map((p) => <li key={p}>{p}</li>)}</ul>
      {isTheOwner
        ? <button type="button" className="btn btn-primary min-h-12 w-full" disabled={busy} onClick={onAgree} data-testid="agree-yes">{busy ? 'Saving…' : `I agree, ${what}`}</button>
        : <p className="m-0 font-medium">Only the owner can agree to this. Ask them to open this page.</p>}
    </div>
  );
}
