'use client';

import { createContext, useContext, type ReactNode } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { mayOpen } from '@/lib/access';

// The links between the website tools. ZP-975: "Your websites" shows only where a business can have its own websites
// (src/app/(admin)/layout.tsx says so); today's single shop does not see it.
const HasWebsites = createContext(false);

export function HasWebsitesProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <HasWebsites.Provider value={value}>{children}</HasWebsites.Provider>;
}
export const useHasWebsites = (): boolean => useContext(HasWebsites);

const TABS = [
  { id: 'sites', label: 'Your websites', href: '/website/sites' },
  { id: 'categories', label: 'Categories', href: '/website/categories' },
  { id: 'reviews', label: 'Reviews', href: '/website/reviews' },
  { id: 'settings', label: 'Site settings', href: '/website/settings' },
] as const;

export function WebsiteTabs({ current }: { current: 'sites' | 'categories' | 'reviews' }) {
  const hasWebsites = useHasWebsites();
  const role = useAuth().user?.role ?? '';
  return (
    <nav className="flex gap-4 text-sm mb-6 border-b border-slate-200 overflow-x-auto" aria-label="Website tools">
      {TABS.filter((t) => (t.id !== 'sites' || hasWebsites) && mayOpen(role, t.href)).map((t) =>
        t.id === current ? (
          <span key={t.id} className="inline-flex shrink-0 items-end max-lg:min-h-11 pb-2 border-b-2 border-brand-olive text-brand-olive-700 font-medium" aria-current="page">
            {t.label}
          </span>
        ) : (
          <Link key={t.id} href={t.href} className="inline-flex shrink-0 items-end max-lg:min-h-11 pb-2 text-slate-600 hover:text-slate-900" data-testid={`website-nav-${t.id}`}>
            {t.label}
          </Link>
        ),
      )}
      {/* The single shop's own way back, as it always had on Categories. */}
      {current === 'categories' && !hasWebsites && (
        <Link href="/products" className="ml-auto inline-flex shrink-0 items-end max-lg:min-h-11 pb-2 text-slate-600 hover:text-slate-900">
          Products →
        </Link>
      )}
    </nav>
  );
}
