'use client';

// ZP-1558: tells the owner, on the first screen and at Website, that a website ends soon, is not paid or is offline.
// Nothing shows to staff, on a single-shop server, or while all is well.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isVyra } from '@/lib/brand';
import { useAuth } from '@/components/AuthProvider';
import { useBrand } from '@/components/BrandProvider';
import { send } from '@/components/websites-ui';
import type { OwnerPlans } from '@/lib/plans/stages';
import { fullness } from '@/lib/plans/tiers';
import { planWords } from '@/lib/plans/words';

export function PlanNotice() {
  const { user } = useAuth();
  const brand = useBrand();
  const wanted = user?.role === 'OWNER' && !isVyra(brand);
  const [plans, setPlans] = useState<OwnerPlans | null>(null);
  useEffect(() => {
    if (wanted) send<OwnerPlans>('/api/business/plan').then((r) => { if (r.ok) setPlans(r.data); });
  }, [wanted]);
  const waiting = (plans?.websites ?? []).filter((w) => !w.open);
  const urgent = (plans?.websites ?? []).filter((w) => w.open).map((w) => ({ ...w, words: planWords(w.plan, plans!.today) })).filter((w) => w.words.urgent);
  // ZP-991: a website that can soon show no more products. The offer promises this at 90%.
  const full = (plans?.websites ?? []).flatMap((w) => { const p = plans!.use.websites[w.service]?.products; return p && ['almost', 'full'].includes(fullness(p)) ? [{ ...w, ...p }] : []; });
  if (!wanted || !(urgent.length || full.length || waiting.length)) return null;
  return (
    <div className="space-y-2" data-testid="plan-notice">
      {urgent.map((w) => (
        <Link key={w.service} href="/settings/your-plan" className={`block min-h-11 rounded-xl border px-4 py-3 text-sm ${w.words.tone === 'bad' ? 'border-rose-200 bg-rose-50 text-rose-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <strong className="block">{w.name}: {w.words.title.toLowerCase()}</strong>
          <span className="mt-0.5 block">{w.words.short} <span className="underline">See your plan</span></span>
        </Link>
      ))}
      {waiting.map((w) => (
        <Link key={w.service} href={`/website/sites/${w.service.replace('website:', '')}`} className="block min-h-11 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="notice-private">
          <strong className="block">{w.name} is still private</strong>
          <span className="mt-0.5 block">Customers cannot see it yet. <span className="underline">Get it ready</span></span>
        </Link>
      ))}
      {full.map((w) => (
        <Link key={w.service} href="/settings/your-plan" className="block min-h-11 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong className="block">{w.name}: {w.used >= w.limit ? 'full' : 'almost full'}</strong>
          <span className="mt-0.5 block">It shows {w.used.toLocaleString('en')} products of {w.limit.toLocaleString('en')} in its plan. <span className="underline">See your plan</span></span>
        </Link>
      ))}
    </div>
  );
}
