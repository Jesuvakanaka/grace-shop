'use client';

import { OfficeMark } from '@/components/ShopBrand';
import { homeOf, isHelp, mayOpen } from '@/lib/access';
import { isVyra } from '@/lib/brand';
import { useBrand } from '@/components/BrandProvider';
import { useAuth } from '@/components/AuthProvider';
import { Sidebar } from '@/components/Sidebar';
import { BottomNav } from '@/components/BottomNav';
import { MoreSheet } from '@/components/MoreSheet';
import { QuickActionSheet } from '@/components/QuickActionSheet';
import { SecondStep } from '@/components/SecondStep';
import { LoginPage } from '@/components/LoginPage';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' });

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout, refresh } = useAuth();
  const brand = useBrand();
  // ZP-1552: a page that is not for this person; everybody's own first page instead of an empty one.
  const pathname = usePathname();
  const router = useRouter();
  const allowed = !user || mayOpen(user.role, pathname);
  const start = user && !allowed && pathname === '/' ? homeOf(user.role) : null;
  useEffect(() => { if (start) router.replace(start); }, [start, router]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-brand-cream">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  // ZP-1628: the server opens nothing for this owner yet, so nothing else is shown.
  if (user.needSecondStep) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 bg-brand-cream p-4" data-testid="need-second-step">
        <div className="flex items-center gap-2.5 pt-4">
          <OfficeMark size={40} className="h-10 w-10 shrink-0" />
          <h1 className="m-0 text-xl font-bold text-slate-900">Keep your shop safe</h1>
        </div>
        <p className="m-0 text-sm text-slate-700">You can see everything in this shop, so your password alone is not enough. Do this once, then your shop opens.</p>
        <SecondStep owner must onDone={refresh} />
        <button type="button" className="link-btn min-h-11 self-center" onClick={logout}>Sign out</button>
      </main>
    );
  }

  return (
    <div className="admin-shell flex min-h-screen bg-brand-cream">
      <Sidebar />

      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Mobile top bar */}
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-white border-b border-slate-200 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <OfficeMark size={32} className="w-8 h-8 shrink-0" />
            <div className="min-w-0">
              <p className={`text-[11px] font-medium text-slate-900 leading-tight truncate ${isVyra(brand) ? 'tracking-[0.32em]' : ''}`}>{brand.name}</p>
              <p className="text-sm font-semibold text-slate-900 truncate">{user.fullName}</p>
            </div>
          </div>
          <div className="w-9 h-9 rounded-full bg-brand-olive-100 flex items-center justify-center text-brand-olive-700 font-semibold text-sm uppercase">
            {user.username?.substring(0, 2) || 'U'}
          </div>
        </header>

        {isHelp(user.role) && (
          <div className="flex items-center justify-between gap-x-4 border-b border-amber-300 bg-amber-50 px-4 py-1 text-sm text-amber-900" data-testid="help-banner">
            <span className="py-1">You are helping {brand.name}{user.helpUntil ? ` until ${clock.format(new Date(user.helpUntil))}` : ''}. {user.role === 'HELP_CHANGE' ? 'You may change products and websites. The owner sees what you change.' : 'You may only look. Saving is refused.'}</span>
            <button type="button" className="link-btn min-h-11 shrink-0" onClick={logout} data-testid="help-leave">Leave</button>
          </div>
        )}

        <main className="flex-1 overflow-auto lg:pb-0 pb-nav">
          {allowed ? children : start ? null : (
            <div className="p-4 md:p-6">
              <div className="card max-w-lg" data-testid="not-for-you">
                <h1 className="m-0 text-xl font-bold text-slate-900">This page is not for you</h1>
                <p className="mt-1 text-sm text-slate-600">{isHelp(user.role) ? 'Vyra\u2019s help sees products and websites only.' : 'If you need it, ask the owner to change what you may do.'}</p>
                <Link href={homeOf(user.role)} className="btn btn-primary mt-4 min-h-12 w-full">Go back</Link>
              </div>
            </div>
          )}
        </main>

        <BottomNav
          onActionClick={() => setActionOpen(true)}
          onMoreClick={() => setMoreOpen(true)}
        />
      </div>

      <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} />
      <QuickActionSheet open={actionOpen} onClose={() => setActionOpen(false)} />
    </div>
  );
}
