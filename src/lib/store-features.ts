// Multi-store, kept simple: the main store (GRACE_SHOP_KEY, default `vyra`) keeps the whole back office. Every other
// store is catalogue-only: its pieces and photos, its stock, its website and its marketing. No sales, cash, refunds,
// expenses, debtors, creditors, day closing or imports. See docs/stores.md.
//
// Pure and client-safe: the admin menus use it to hide pages, and authorize() (src/lib/api-auth.ts) uses it to refuse
// the money APIs for a catalogue-only store.

/** Back-office pages a catalogue-only store has. Anything else sends them to Products. */
export const CATALOG_PAGES: readonly string[] = [
  '/products',
  '/capture',
  '/stock-ledger',
  '/website',
  '/marketing',
  '/insights',
  '/stores',
  '/settings/password',
];

/** APIs a catalogue-only store may call once signed in. */
export const CATALOG_APIS: readonly string[] = [
  '/api/auth',
  '/api/products',
  '/api/capture',
  '/api/upload',
  '/api/images',
  '/api/videos',
  '/api/stock-movements',
  '/api/website',
  '/api/marketing',
  '/api/insights',
  '/api/stores',
];

/** The landing page of a catalogue-only store. */
export const CATALOG_HOME = '/products';

function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + '/');
}

export function isCatalogOnlyStore(storeKey: string, mainStoreKey: string): boolean {
  return storeKey !== mainStoreKey;
}

export function isCatalogPage(pathname: string): boolean {
  return CATALOG_PAGES.some((p) => under(pathname, p));
}

export function isCatalogApi(pathname: string): boolean {
  return CATALOG_APIS.some((p) => under(pathname, p));
}
