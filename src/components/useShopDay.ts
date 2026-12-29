'use client';
// ZP-1125: "today" is the server's shop day (GET /api/shop-day), never the browser's clock. Between 00:00 and 02:00 in
// Harare the browser's UTC date is still yesterday, so no money screen may start from new Date().
import { useEffect, useState } from 'react';

export interface ShopDay {
  /** Today on the server, YYYY-MM-DD. */
  today: string;
  /** For the owner, for example "Sunday 29 November 2026". */
  label: string;
  /** True once today is signed off: nothing more can be recorded on it. */
  closed: boolean;
}

/** `version`: change it to ask the server again (a record was refused, so today may have been closed meanwhile). */
export function useShopDay(version = 0): ShopDay | null {
  const [day, setDay] = useState<ShopDay | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/shop-day')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.today) setDay({ today: d.today, label: d.label, closed: d.closed === true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [version]);
  return day;
}

/**
 * A chosen day for a money screen: starts empty, becomes the server's today when it is known, and then follows the
 * owner's choice. Screens wait for a day before they load anything.
 */
export function useShopDate(): [string, (d: string) => void, ShopDay | null] {
  const shop = useShopDay();
  const [chosen, setChosen] = useState('');
  return [chosen || shop?.today || '', setChosen, shop];
}
