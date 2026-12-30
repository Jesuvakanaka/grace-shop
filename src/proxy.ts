import { NextResponse, type NextRequest } from 'next/server';
import { decideHostRouting, hostRoutingConfigFromEnv } from '@/lib/host-routing';
import { isProductPreviewRequest, PREVIEW_RESPONSE_HEADERS } from '@/lib/storefront/product-route';
import { BRAND_ICON_FILES, BRAND_ICON_PATH, isVyra } from '@/lib/brand';
import { currentBrand, multiBusiness } from '@/lib/business-context';
import { liveAllowedByEnv } from '@/lib/marketing/flags';
import { pagePolicy } from '@/lib/security-headers';
import { isReviewPagePath, REVIEW_RESPONSE_HEADERS } from '@/lib/reviews/route-headers';

/**
 * ZP-485: host-based routing. The decision lives in src/lib/host-routing.ts.
 * - Storefront host: clean URLs rewritten onto /site/**, everything private 404.
 * - Admin host / unknown host / no env: unchanged, plus X-Robots-Tag noindex.
 */
export function proxy(request: NextRequest) {
  // ZP-975: a shop that is not VYRA has its own browser-tab and home-screen icons.
  if (BRAND_ICON_FILES.test(request.nextUrl.pathname) && !isVyra(currentBrand())) {
    const url = request.nextUrl.clone();
    url.search = url.pathname.endsWith('.svg') ? '?as=svg' : '?size=180';
    url.pathname = BRAND_ICON_PATH;
    return NextResponse.rewrite(url);
  }
  const decision = decideHostRouting(
    // Host header first; the request URL's host only if the header is absent
    // (Next derives that URL from the same header, so the two agree).
    { host: request.headers.get('host') ?? request.nextUrl.host, pathname: request.nextUrl.pathname },
    hostRoutingConfigFromEnv()
  );

  // ZP-495: with several businesses every page says which scripts may run. Next puts the number on its own scripts.
  const headers = new Headers(request.headers);
  headers.delete('x-nonce'); // never the visitor's own
  let policy = '';
  if (multiBusiness() && !request.nextUrl.pathname.startsWith('/api/')) {
    const nonce = btoa(crypto.randomUUID());
    policy = pagePolicy(nonce, { dev: process.env.NODE_ENV === 'development', ads: liveAllowedByEnv() });
    headers.set('x-nonce', nonce);
    headers.set('content-security-policy', policy);
  }
  const init = policy ? { request: { headers } } : undefined;
  const guarded = (response: NextResponse) => {
    if (policy) response.headers.set('content-security-policy', policy);
    return withPreviewHeaders(request, response);
  };

  // ZP-1677: each website's own /robots.txt and /sitemap.xml.
  const file = policy && !(decision.action === 'next' && decision.noindex) ? /^\/(robots(?=\.txt$)|sitemap(?=\.xml$))/.exec(request.nextUrl.pathname)?.[1] : null;
  if (file) {
    const url = request.nextUrl.clone();
    url.pathname = `/api/public/search-engines/${file}`;
    return NextResponse.rewrite(url);
  }

  switch (decision.action) {
    case 'rewrite': {
      const url = request.nextUrl.clone();
      url.pathname = decision.pathname;
      return guarded(NextResponse.rewrite(url, init));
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
      const response = NextResponse.next(init);
      if (decision.noindex) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return guarded(response);
    }
  }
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
