'use client';
// ZP-1125: one line naming today as the server counts it ("Today: Sunday 29 November 2026").
import type { ShopDay } from '@/components/useShopDay';

export function ShopToday({ shop, className = '' }: { shop: ShopDay | null; className?: string }) {
  if (!shop) return null;
  return (
    <p className={`text-sm text-slate-600 ${className}`} data-testid="shop-today" data-day={shop.today}>
      Today: {shop.label}
    </p>
  );
}
