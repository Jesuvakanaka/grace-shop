import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { storeForPage } from "@/lib/storefront/store-page";
import { SiteBaseProvider } from "@/components/storefront";
import { SimpleTopBar } from "@/components/storefront/SimpleTopBar";
import { StorefrontFrame } from "@/components/storefront/feed/StorefrontFrame";
import { FeedViewProvider } from "@/components/storefront/feed/FeedView";
import { getFeedViewMode } from "@/lib/site-settings/public";
import { ShellMenuProvider } from "@/components/storefront/ShellMenu";
import { getMenuData } from "@/lib/storefront/menu-data";
import { getShellData } from "@/lib/storefront/shell";
import { AnalyticsProvider } from "@/lib/analytics/provider";
import { MetaPixel } from "@/components/storefront/MetaPixel";
import { getStorefrontPixel } from "@/lib/marketing/pixel-request";

// ZP-487: the VYRA storefront shell. Served at /site/** on the admin/UAT host
// and at clean paths on a storefront host (src/proxy.ts). It sits outside
// src/app/(admin), so there is no AuthProvider / AppShell: no session fetch,
// no login screen, no admin chrome. Fonts (Cormorant Garamond, Jost) and
// globals.css come from the root layout.
//
// Landmarks: skip link, <main id="main">; ZP-514: the few pages that are
// not the feed (privacy, review form, 404) get a simple top bar (wordmark +
// "Back to the looks"), no header navigation and no footer. Reads the request host for link prefixing, so storefront
// pages render dynamically; their data comes from the cached reads.
//
// ZP-543: FeedViewProvider (first) sets <html data-feed-view> before first
// paint from the owner's Feed view setting (docs/storefront/feed.md).
//
// ZP-500: the landing page (/) is a full-screen feed with no header or
// footer; StorefrontFrame decides that from the selected layout segment.
// Multi-store: this shell serves one store's pages, at /<store>/... (src/proxy.ts names the store on the request).
// A store that doesn't exist, is paused, or is still a draft (outside the admin host's preview) is a 404.
type LayoutProps = Readonly<{ children: React.ReactNode; params: Promise<{ store: string }> }>;

export async function generateMetadata({ params }: { params: Promise<{ store: string }> }): Promise<Metadata> {
  const { store } = await params;
  const found = await storeForPage(store);
  const name = found?.key === "vyra" || !found ? "VYRA" : found.name;
  return {
    title: {
      template: `%s – ${name}`,
      default: found?.key === "vyra" || !found ? "VYRA – Wear Different." : `${name} on VYRA`,
    },
    description: found?.key === "vyra" || !found ? "VYRA. Wear different. Premium fashion, in store and on WhatsApp." : `${name}, on VYRA. Enquire on WhatsApp.`,
    // Not launched yet: keep every storefront page out of search engines.
    robots: { index: false, follow: false },
  };
}

export default async function StorefrontLayout({ children, params }: LayoutProps) {
  const { store } = await params;
  if (!(await storeForPage(store))) notFound();
  const [shell, menu, feedView, pixel] = await Promise.all([getShellData(), getMenuData(), getFeedViewMode(), getStorefrontPixel()]);
  const tree = (
    // ZP-543: first, so its inline script sets <html data-feed-view> before the feed is painted.
    <FeedViewProvider mode={feedView}>
      <SiteBaseProvider base={shell.base}>
        {/* ZP-493: first-party, anonymous analytics (visit_start / visit_end). See /privacy. */}
        <AnalyticsProvider />
        {/* ZP-503: the menu's content for the header and the landing feed. */}
        <ShellMenuProvider menu={menu}>
          <StorefrontFrame
            skipLink={
              <a
                href="#main"
                className="sf-focus sf-label sr-only z-50 bg-brand-ink px-4 py-4 text-brand-cream focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:inline-flex focus:min-h-11 focus:items-center"
              >
                Skip to content
              </a>
            }
            header={<SimpleTopBar homeHref={shell.homeHref} />}
          >
            {children}
          </StorefrontFrame>
        </ShellMenuProvider>
      </SiteBaseProvider>
    </FeedViewProvider>
  );
  // ZP-1200: the browser Meta Pixel, only when the whole pixel gate passes (live env, live setting, a Pixel ID, a connected
  // ad account). Otherwise the page is exactly the tree above: no script, no extra markup (tests/marketing-pixel-storefront.test.ts).
  return pixel ? (
    <>
      {tree}
      <MetaPixel pixelId={pixel.pixelId} />
    </>
  ) : (
    tree
  );
}
