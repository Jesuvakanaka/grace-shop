'use client';
// ZP-1200: the Marketing hub (OWNER only). Checks the hub is on (GET /api/marketing/status answers 404 when
// GRACE_MARKETING_HUB is "false") and shares the live status with every screen. See docs/marketing/hub.md.
// Show only Quick post (Settings): only Quick post and the screens it needs have tabs, and any other Marketing
// screen sends the owner to Quick post (see src/lib/marketing/quick-only.ts).
import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { HubStatusContext, Loading, MarketingTabs, type HubStatusDto } from '@/components/marketing/parts';
import { quickOnlyAllows } from '@/lib/marketing/quick-only';

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  const { isTheOwner, loading } = useAuth();
  const [status, setStatus] = useState<HubStatusDto | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'off'>('loading');
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const quickOnly = status?.quickPostOnly === true;
  const hidden = quickOnly && !quickOnlyAllows(pathname);

  const load = useCallback(() => {
    fetch('/api/marketing/status')
      .then(async (r) => {
        if (!r.ok) return setState('off');
        setStatus((await r.json()) as HubStatusDto);
        setState('ok');
      })
      .catch(() => setState('off'));
  }, []);

  useEffect(() => {
    if (isTheOwner) load();
  }, [isTheOwner, load]);

  useEffect(() => {
    if (hidden) router.replace('/marketing/quick');
  }, [hidden, router]);

  if (loading) return <Loading />;
  if (!isTheOwner) return <EmptyState icon="🔒" title="Owner only" description="Marketing is only for the owner." />;
  if (state === 'loading') return <Loading />;
  if (state === 'off') return <EmptyState icon="📣" title="Marketing is switched off" description="The Marketing hub is turned off on this server." />;
  if (hidden) return <Loading what="Opening Quick post…" />;

  return (
    <HubStatusContext.Provider value={{ status, reload: load }}>
      {/* The page gutter, as on the other admin pages: 16px on phones, 24px from small screens up. */}
      <div className="min-w-0 px-4 py-4 sm:p-6">
        <PageHeader title="Marketing" subtitle={quickOnly ? 'Quick post: make a post from a product photo' : 'Plan, approve and share your posts'} />
        <MarketingTabs quickOnly={quickOnly} />
        {children}
      </div>
    </HubStatusContext.Provider>
  );
}
