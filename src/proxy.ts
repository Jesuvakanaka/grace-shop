import { NextResponse, type NextRequest } from 'next/server';
import { decideHostRouting, hostRoutingConfigFromEnv, storeSegment, STOREFRONT_PREFIX, type HostRoutingConfig } from '@/lib/host-routing';
import { STORE_HEADER } from '@/lib/shop-key';
import { isProductPreviewRequest, PREVIEW_RESPONSE_HEADERS } from '@/lib/storefront/product-route';
import { isReviewPagePath, REVIEW_RESPONSE_HEADERS } from '@/lib/reviews/route-headers';

/**
 * ZP-485: host-based routing. The decision lives in src/lib/host-routing.ts.
 * - Storefront host: clean URLs rewritten onto /site/**, everything private 404.
 * - Admin host / unknown host / no env: unchanged, plus X-Robots-Tag noindex.
 */
export function proxy(request: NextRequest) {
  const config = hostRoutingConfigFromEnv();
  const decision = decideHostRouting(
    // Host header first; the request URL's host only if the header is absent
    // (Next derives that URL from the same header, so the two agree).
    { host: request.headers.get('host') ?? request.nextUrl.host, pathname: request.nextUrl.pathname },
    config
  );

  // Multi-store: the store of this request, on a request header only this proxy sets (src/lib/shop-key.ts). A copy
  // sent by the browser is always dropped.
  const store = decision.action === 'rewrite' || decision.action === 'next' ? decision.store ?? publicApiStore(request, config) : null;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(STORE_HEADER);
  if (store) requestHeaders.set(STORE_HEADER, store);

  switch (decision.action) {
    case 'rewrite': {
      const url = request.nextUrl.clone();
      url.pathname = decision.pathname;
      return withPreviewHeaders(request, NextResponse.rewrite(url, { request: { headers: requestHeaders } }));
    }
    case 'redirect': {
      const url = request.nextUrl.clone();
      url.pathname = decision.pathname;
      return withPreviewHeaders(request, NextResponse.redirect(url, 308));
    }
    case 'not-found':
      return new NextResponse('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    case 'next': {
      const response = NextResponse.next({ request: { headers: requestHeaders } });
      if (decision.noindex) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return withPreviewHeaders(request, response);
    }
  }
}

/** Public API prefixes that read one store's records (analytics, hearts, reviews, product lists, feeds). */
const STORE_API_PREFIXES = ['/api/public/', '/api/images/public/', '/api/videos/public/'];

/**
 * Multi-store: the store a public API call is for: `?store=` when the page sent it, else the store page it was
 * called from (same-site Referer), else the default store (the single-shop site's callers).
 */
function publicApiStore(request: NextRequest, config: HostRoutingConfig): string | null {
  const path = request.nextUrl.pathname;
  if (!STORE_API_PREFIXES.some((p) => path.startsWith(p))) return null;
  const asked = storeSegment(request.nextUrl.searchParams.get('store') ?? undefined);
  if (asked) return asked;
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const from = new URL(referer);
      if (from.host === request.nextUrl.host) {
        const parts = from.pathname.split('/');
        const segment = parts[1] === STOREFRONT_PREFIX.slice(1) ? parts[2] : parts[1];
        const fromStore = storeSegment(segment);
        if (fromStore) return fromStore;
      }
    } catch {
      // Not a URL: ignore it.
    }
  }
  return config.defaultStore ?? 'vyra';
}

/**
 * ZP-490: a product URL with `?preview=<token>` (valid or not) must not leak
 * the token through Referer or into a shared cache. A page cannot set response
 * headers in Next 16, so the proxy adds them (src/lib/storefront/product-route.ts).
 */
function withPreviewHeaders(request: NextRequest, response: NextResponse): NextResponse {
  if (isProductPreviewRequest(request.nextUrl.pathname, request.nextUrl.searchParams)) {
    for (const [name, value] of Object.entries(PREVIEW_RESPONSE_HEADERS)) response.headers.set(name, value);
  }
  // ZP-508: /review/<token> must not leak the token (Referer) or be cached.
  if (isReviewPagePath(request.nextUrl.pathname)) {
    for (const [name, value] of Object.entries(REVIEW_RESPONSE_HEADERS)) response.headers.set(name, value);
  }
  return response;
}

export const config = {
  // Everything except build assets and the image optimiser (never host-specific).
  matcher: ['/((?!_next/static|_next/image).*)'],
};
