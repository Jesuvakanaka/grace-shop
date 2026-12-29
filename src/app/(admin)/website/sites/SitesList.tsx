'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { PlanNotice } from '@/components/PlanNotice';
import { WebsiteTabs } from '@/components/WebsiteTabs';
import { OwnersOnly, Picture, send } from '@/components/websites-ui';
import type { Website } from '@/lib/business-context';

export function SitesList() {
  const { isOwner, loading: authLoading } = useAuth();
  const [sites, setSites] = useState<(Website & { showing: number })[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await send<{ sites: (Website & { showing: number })[] }>('/api/website/sites');
    setError(r.ok ? null : r.data.error || 'Could not load your websites.');
    if (r.ok) setSites(r.data.sites);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch on mount
    if (isOwner) load();
  }, [isOwner, load]);

  if (!authLoading && !isOwner) return <OwnersOnly />;
  return (
    <div className="max-w-4xl p-4 md:p-6">
      <div className="mb-1 text-sm text-slate-500">Website</div>
      <h1 className="mb-2 text-2xl font-bold">Your websites</h1>
      <WebsiteTabs current="sites" />
      <div className="mb-4"><PlanNotice /></div>
      {!!sites?.length && <p className="mb-4 text-sm text-slate-600">Tap a website to change its name, logo, WhatsApp number, products and prices.</p>}
      {error ? (
        <div className="card text-rose-700" role="alert">
          {error} <button type="button" className="link-btn" onClick={load}>Try again</button>
        </div>
      ) : !sites ? (
        <p className="text-slate-500">Loading…</p>
      ) : !sites.length ? (
        <div className="card space-y-3" data-testid="no-sites">
          <p className="font-medium text-slate-900">You have no website yet.</p>
          <p className="text-sm text-slate-600">You can add products and make photos now. When you get a website, choose which of them it shows.</p>
          <Link href="/products" className="btn btn-primary min-h-12">Your products</Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {sites.map((s) => (
            <li key={s.id}>
              <Link href={`/website/sites/${s.id}`} className="card-hover flex items-center gap-4" data-testid={`site-${s.id}`}>
                <Picture imageKey={s.logoKey} size={56} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-slate-900">{s.name}</span>
                  {!s.open && <span className="badge badge-warning my-1">Private: get it ready</span>}
                  <span className="block truncate text-sm text-slate-500">{s.host}</span>
                  <span className="block text-sm text-slate-600">{s.showing} {s.showing === 1 ? 'product' : 'products'} on show</span>
                </span>
                <span className="text-slate-400" aria-hidden>›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
