'use client';
// ZP-1200: the audit log: who changed what.
// ZP-1120 (MM-15-AC5): each row also shows the revision before and after, the reason, the old and new value of
// each changed field, and what the platform said for provider actions.
import React, { useEffect, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { mk } from '@/components/marketing/api';
import { ErrorNote, Loading } from '@/components/marketing/parts';

interface Change { from: unknown; to: unknown }
interface Provider { provider: string; externalId?: string | null; externalUrl?: string | null; status?: string | number | null }
interface Entry {
  id: number; actor: string; action: string; entity: string; entityId: number | null; detail: unknown; createdAt: string
  revisionBefore?: number | null; revisionAfter?: number | null; reason?: string | null
}

const show = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
};

function split(detail: unknown): { changes: Record<string, Change> | null; provider: Provider | null; rest: Record<string, unknown> | null } {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return { changes: null, provider: null, rest: detail === null || detail === undefined ? null : { value: detail } };
  const { changes, provider, ...rest } = detail as Record<string, unknown>;
  return {
    changes: changes && typeof changes === 'object' ? (changes as Record<string, Change>) : null,
    provider: provider && typeof provider === 'object' ? (provider as Provider) : null,
    rest: Object.keys(rest).length > 0 ? rest : null,
  };
}

function Row({ r }: { r: Entry }) {
  const { changes, provider, rest } = split(r.detail);
  const link = provider?.externalUrl && /^https:\/\//i.test(provider.externalUrl) ? provider.externalUrl : null;
  return (
    <li className="p-3 text-sm" data-testid="activity-row">
      <p><strong>{r.actor}</strong> <span className="text-slate-700">{r.action}</span> <span className="text-slate-500">{r.entity}{r.entityId ? ` #${r.entityId}` : ''}</span></p>
      <p className="text-xs text-slate-400">
        {new Date(r.createdAt).toLocaleString()}
        {r.revisionBefore ? <span data-testid="activity-revision"> · revision {r.revisionBefore} → {r.revisionAfter ?? r.revisionBefore + 1}</span> : null}
      </p>
      {r.reason ? <p className="mt-1 text-xs text-slate-700" data-testid="activity-reason"><span className="font-medium">Why:</span> {r.reason}</p> : null}
      {changes && Object.keys(changes).length > 0 ? (
        <dl className="mt-1 space-y-1 text-xs" data-testid="activity-changes">
          {Object.entries(changes).map(([k, c]) => (
            <div key={k} className="break-words">
              <dt className="inline font-medium text-slate-700">{k}: </dt>
              <dd className="inline text-slate-600"><span className="text-slate-500 line-through decoration-slate-300">{show(c.from)}</span> → {show(c.to)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {provider ? (
        <p className="mt-1 break-words text-xs text-slate-600" data-testid="activity-provider">
          <span className="font-medium">From {provider.provider}:</span>{' '}
          {[provider.status !== undefined && provider.status !== null ? String(provider.status) : null, provider.externalId ? `ID ${provider.externalId}` : null].filter(Boolean).join(' · ')}
          {link ? <>{provider.externalId || provider.status ? ' · ' : ''}<a className="text-indigo-700 underline" href={link} target="_blank" rel="noreferrer noopener">open</a></> : null}
        </p>
      ) : null}
      {rest ? <p className="mt-1 break-words text-xs text-slate-500">{JSON.stringify(rest)}</p> : null}
    </li>
  );
}

export default function ActivityPage() {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    mk<{ entries: Entry[] }>('/api/marketing/audit?limit=100').then((d) => setRows(d.entries)).catch((e) => setError(e.message));
  }, []);
  if (!rows) return error ? <ErrorNote message={error} /> : <Loading />;
  if (rows.length === 0) return <EmptyState icon="🗒️" title="No activity yet" description="Every change in Marketing is written down here." />;
  return (
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white" data-testid="activity-list">
      {rows.map((r) => <Row key={r.id} r={r} />)}
    </ul>
  );
}
