/**
 * ZP-485: host-based routing, the "two front doors".
 *
 * One Next.js app serves two audiences:
 * - the private back office (admin host, today's UAT URL, local dev), and
 * - the public VYRA storefront (storefront host), whose pages live under
 *   `src/app/site/**` and are served at clean paths (`/shop` -> `/site/shop`).
 *
 * This module is the pure decision; `src/proxy.ts` applies it. Hosts come from
 * GRACE_STOREFRONT_HOSTS / GRACE_ADMIN_HOSTS (comma-separated). With neither set,
 * every host is admin, which is exactly the behaviour before ZP-485.
 */

export interface HostRoutingConfig {
  storefrontHosts: string[];
  adminHosts: string[];
  /** Multi-store: the store old single-shop links (/shop, /p/x) now belong to. GRACE_SHOP_KEY, default "vyra". */
  defaultStore?: string;
}

export type HostKind = 'storefront' | 'admin';

export type HostRoutingDecision =
  /** Serve as-is. `noindex` adds `X-Robots-Tag: noindex, nofollow`. `store`: the store's page being served. */
  | { action: 'next'; noindex: boolean; store?: string }
  /** Serve the storefront page at this internal path (URL stays clean). `store`: the store whose page it is. */
  | { action: 'rewrite'; pathname: string; store?: string }
  /** Permanent (308) redirect to this clean path. */
  | { action: 'redirect'; pathname: string }
  /** Plain 404, no redirect, no hint that anything lives there. */
  | { action: 'not-found' };

/** The internal path prefix of the storefront pages. */
export const STOREFRONT_PREFIX = '/site';

/**
 * Top-level admin page sections (directories under `src/app/(admin)/`).
 * On the storefront host these are a hard 404. tests/host-routing.test.ts
 * fails if a new admin section is added without listing it here.
 */
export const ADMIN_PAGE_SECTIONS: readonly string[] = [
  'capture',
  'cash',
  'closing',
  'creditors',
  'daily-log',
  'debtors',
  'expenses',
  'import',
  'insights',
  'marketing',
  'products',
  'reports',
  'sales',
  'settings',
  'stock-ledger',
  // Multi-store: the platform admin's Stores screen.
  'stores',
  'website',
];

/**
 * Multi-store: the storefront pages of the single-shop site. Each store now has them under its own address
 * (/<store>/shop, /<store>/p/<slug>); the old addresses redirect to the default store's, so shared links keep working.
 */
export const LEGACY_STOREFRONT_SECTIONS: readonly string[] = ['shop', 'new', 'collections', 'p', 'visit', 'about', 'privacy', 'review'];

/**
 * Names a store can't take: every top-level path of the public site and the back office, so /<store> never hides a
 * page. tests/stores.test.ts fails if a new storefront page or admin section is added without being listed.
 */
export const RESERVED_STORE_KEYS: ReadonlySet<string> = new Set([
  ...LEGACY_STOREFRONT_SECTIONS,
  'stores', 'site', 'api', 'brand', '_next', 'admin', 'login', 'logout', 'setup', 'account', 'help', 'www', 'static', 'public',
  'icon', 'apple-icon', 'manifest', 'robots', 'sitemap', 'favicon',
  ...ADMIN_PAGE_SECTIONS,
]);

const STORE_SEGMENT = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The store a path segment names: a well-formed, unreserved store key; else null. */
export function storeSegment(segment: string | undefined): string | null {
  if (!segment || !STORE_SEGMENT.test(segment) || RESERVED_STORE_KEYS.has(segment)) return null;
  return segment;
}

/** API prefixes the storefront may call. Everything else under /api is 404 there. */
const PUBLIC_API_PREFIXES = ['/api/public/', '/api/images/public/', '/api/videos/public/'];

/** Top-level public files: `public/*.ext` and app metadata files (icon, manifest, robots, sitemap). */
const TOP_LEVEL_FILE = /^\/[^/]+\.(?:svg|png|ico|jpe?g|webp|gif|avif|txt|xml|webmanifest|json|woff2?)$/i;

/** `Host` header -> lowercase hostname without port or trailing dot; null if missing. */
export function normalizeHost(host: string | null | undefined): string | null {
  if (host == null) return null;
  let h = host.trim().toLowerCase();
  if (!h) return null;
  if (h.startsWith('[')) {
    // Bracketed IPv6: "[::1]:3485" -> "[::1]"
    const end = h.indexOf(']');
    h = end === -1 ? h : h.slice(0, end + 1);
  } else {
    const colon = h.indexOf(':');
    if (colon !== -1) h = h.slice(0, colon);
  }
  h = h.replace(/\.+$/, '');
  return h || null;
}

/** Parse a comma-separated env value into normalised hostnames. */
export function parseHostList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((part) => normalizeHost(part))
    .filter((h): h is string => h !== null);
}

/** Read the routing config from the environment (defaults: empty = admin everywhere). */
export function hostRoutingConfigFromEnv(env: Record<string, string | undefined> = process.env): HostRoutingConfig {
  const store = env.GRACE_SHOP_KEY;
  return {
    storefrontHosts: parseHostList(env.GRACE_STOREFRONT_HOSTS),
    adminHosts: parseHostList(env.GRACE_ADMIN_HOSTS),
    defaultStore: store && STORE_SEGMENT.test(store) ? store : 'vyra',
  };
}

function listMatches(list: string[], host: string): boolean {
  return list.includes(host) || (host.startsWith('www.') && list.includes(host.slice(4)));
}

/**
 * Which front door a request came through.
 * - A listed storefront host (or `www.` + one) is the storefront. This wins over
 *   the admin list if a host is (mis)listed in both: least exposure.
 * - Everything else is admin: listed admin hosts, the Cloud Run *.run.app and
 *   tag URLs, startup probes, and a missing Host header. The admin side has its
 *   own sign-in, so falling back to it never exposes data; falling back to the
 *   storefront would break /api/health probes and the UAT URL.
 */
export function classifyHost(host: string | null | undefined, config: HostRoutingConfig): HostKind {
  const h = normalizeHost(host);
  if (h !== null && listMatches(config.storefrontHosts, h)) return 'storefront';
  return 'admin';
}

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function decideStorefront(pathname: string, defaultStore: string): HostRoutingDecision {
  const lower = pathname.toLowerCase();

  // Build output and image optimiser.
  if (isUnder(lower, '/_next')) return { action: 'next', noindex: false };

  // APIs: only the explicitly public prefixes.
  if (isUnder(lower, '/api')) {
    return PUBLIC_API_PREFIXES.some((p) => lower.startsWith(p))
      ? { action: 'next', noindex: false }
      : { action: 'not-found' };
  }

  // Admin pages: never on the storefront host, whatever follows the section.
  const firstSegment = lower.split('/')[1] ?? '';
  if (ADMIN_PAGE_SECTIONS.includes(firstSegment)) return { action: 'not-found' };

  // Public assets.
  if (isUnder(lower, '/brand') || TOP_LEVEL_FILE.test(pathname)) return { action: 'next', noindex: false };

  // The internal prefix is not a public URL: send /site/x to /x.
  if (isUnder(lower, STOREFRONT_PREFIX)) {
    const rest = pathname.slice(STOREFRONT_PREFIX.length);
    return { action: 'redirect', pathname: rest === '' || rest === '/' ? '/' : rest };
  }

  // Multi-store: / is the VYRA main page (every live store); an old single-shop page goes to the default store's;
  // /<store>/... is that store's page.
  if (pathname === '/') return { action: 'rewrite', pathname: STOREFRONT_PREFIX };
  if (LEGACY_STOREFRONT_SECTIONS.includes(firstSegment)) return { action: 'redirect', pathname: `/${defaultStore}${pathname}` };
  const store = storeSegment(pathname.split('/')[1]);
  return store
    ? { action: 'rewrite', pathname: `${STOREFRONT_PREFIX}${pathname}`, store }
    : { action: 'rewrite', pathname: `${STOREFRONT_PREFIX}${pathname}` };
}

/** Admin host: /site/<store>/... is that store's page; an old /site/<page> goes to the default store's. */
function decideAdmin(pathname: string, defaultStore: string): HostRoutingDecision {
  if (isUnder(pathname, STOREFRONT_PREFIX)) {
    const segment = pathname.slice(STOREFRONT_PREFIX.length).split('/')[1] ?? '';
    if (LEGACY_STOREFRONT_SECTIONS.includes(segment.toLowerCase())) {
      return { action: 'redirect', pathname: `${STOREFRONT_PREFIX}/${defaultStore}${pathname.slice(STOREFRONT_PREFIX.length)}` };
    }
    const store = storeSegment(segment);
    if (store) return { action: 'next', noindex: true, store };
  }
  return { action: 'next', noindex: true };
}

/** The routing decision for one request. Admin requests are untouched apart from noindex. */
export function decideHostRouting(
  request: { host: string | null | undefined; pathname: string },
  config: HostRoutingConfig
): HostRoutingDecision {
  const defaultStore = config.defaultStore ?? 'vyra';
  if (classifyHost(request.host, config) === 'storefront') return decideStorefront(request.pathname, defaultStore);
  return decideAdmin(request.pathname, defaultStore);
}
