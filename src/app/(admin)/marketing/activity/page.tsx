'use client';
// ZP-1200: the audit log: who changed what.
// ZP-1120 (MM-15-AC5): each row also says why, the version, each changed field before and after, and what the
// platform said. Everything is in plain words (describeActivity): no JSON, code names or status codes.
import React, { useEffect, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { mk } from '@/components/marketing/api';
import { ErrorNote, Loading } from '@/components/marketing/parts';
import { describeActivity, type ActivityNames, type AuditRow } from '@/lib/marketing/activity-words';

function Row({ r, names }: { r: AuditRow; names: ActivityNames }) {
  const v = describeActivity(r, names);
  return (
    <li className="p-4 text-sm text-slate-800" data-testid="activity-row">
      <p><strong>{v.who}</strong> {v.what}</p>
      <p className="mt-0.5 text-xs text-slate-600">
        <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString()}</time>
        {v.version ? <span data-testid="activity-version"> · Version {v.version}</span> : null}
      </p>
      {v.reason ? <p className="mt-2" data-testid="activity-reason"><span className="font-semibold">Why: </span>{v.reason}</p> : null}
      {v.status ? <p className="mt-2"><span className="font-semibold">Status: </span>{v.status}</p> : null}
      {v.changes.length > 0 ? (
        <div className="mt-2 space-y-2" data-testid="activity-changes">
          {v.changes.map((c) => (
            <div key={c.label} className="rounded-lg bg-slate-50 p-2">
              <p className="font-semibold">{c.label}</p>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 break-words">
                <dt className="text-slate-700">Before:</dt><dd className="text-slate-800">{c.before}</dd>
                <dt className="text-slate-700">After:</dt><dd className="text-slate-900">{c.after}</dd>
              </dl>
            </div>
          ))}
        </div>
      ) : null}
      {v.facts.length > 0 ? (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 break-words">
          {v.facts.map((f) => <React.Fragment key={f.label}><dt className="text-slate-700">{f.label}:</dt><dd>{f.value}</dd></React.Fragment>)}
        </dl>
      ) : null}
      {v.provider ? (
        <div className="mt-2 break-words" data-testid="activity-provider">
          <p>
            <span className="font-semibold">{v.provider.from} said: </span>
            {[v.provider.status, v.provider.id ? `${v.provider.idLabel} ${v.provider.id}` : null].filter(Boolean).join(', ') || 'done'}
          </p>
          {v.provider.url ? (
            <a className="inline-flex min-h-[44px] items-center font-medium text-indigo-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700"
              href={v.provider.url} target="_blank" rel="noreferrer noopener">
              {v.provider.linkText}<span className="sr-only"> (opens in a new tab)</span><span aria-hidden="true">&nbsp;↗</span>
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export default function ActivityPage() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [names, setNames] = useState<ActivityNames>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    mk<{ entries: AuditRow[]; names?: ActivityNames }>('/api/marketing/audit?limit=100').then((d) => { setNames(d.names ?? {}); setRows(d.entries); }).catch((e) => setError(e.message));
  }, []);
  if (!rows) return error ? <ErrorNote message={error} /> : <Loading />;
  if (rows.length === 0) return <EmptyState icon="🗒️" title="No activity yet" description="Every change in Marketing is written down here." />;
  return (
    <section aria-labelledby="activity-heading">
      <h2 id="activity-heading" className="mb-2 text-base font-semibold text-slate-900">Activity</h2>
      <p className="mb-3 text-sm text-slate-700">Every change in Marketing, newest first: who did it, what changed and why.</p>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white" data-testid="activity-list">
        {rows.map((r) => <Row key={r.id} r={r} names={names} />)}
      </ul>
    </section>
  );
}
