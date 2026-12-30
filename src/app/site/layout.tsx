import { brandTitle, hasPages, isVyra } from "@/lib/brand";
import { currentBrand, multiBusiness } from "@/lib/business-context";
import { mayBeFound } from "@/lib/websites/search-engines";
import { colourSheet } from "@/lib/websites/colours";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { SiteBaseProvider } from "@/components/storefront";
import { CatalogueFooter } from "@/components/storefront/catalogue/CatalogueFooter";
import { CatalogueHeader } from "@/components/storefront/catalogue/CatalogueHeader";
import { LookNote } from "@/components/storefront/LookNote";
import { SimpleTopBar } from "@/components/storefront/SimpleTopBar";
import { StorefrontFrame } from "@/components/storefront/feed/StorefrontFrame";
import { FeedViewProvider } from "@/components/storefront/feed/FeedView";
import { FeedQuiet } from "@/components/storefront/feed/FirstLook";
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
export function generateMetadata(): Metadata {
  const brand = currentBrand();
  return {
    title: { template: `%s – ${brand.name}`, default: brandTitle(brand) },
    description: isVyra(brand) ? "VYRA. Wear different. Premium fashion, in store and on WhatsApp." : brandTitle(brand),
    // Not launched yet: keep every storefront page out of search engines, but for a customer's open website on the live server.
    robots: mayBeFound() ? undefined : { index: false, follow: false },
  };
}

export default async function StorefrontLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [shell, menu, feedView, pixel] = await Promise.all([getShellData(), getMenuData(), getFeedViewMode(), getStorefrontPixel()]);
  const nonce = multiBusiness() ? ((await headers()).get("x-nonce") ?? undefined) : undefined;
  // ZP-975: a website's own colours, over the variables in globals.css. VYRA has none.
  const colours = colourSheet(currentBrand().colours);
  const pages = hasPages(currentBrand());
  const tree = (
    // ZP-543: first, so its inline script sets <html data-feed-view> before the feed is painted.
    <FeedViewProvider mode={feedView} nonce={nonce}>
      {colours && <style data-testid="site-colours">{colours}</style>}
      {multiBusiness() && !pages ? <FeedQuiet /> : null}
      <SiteBaseProvider base={shell.base}>
        {/* ZP-493: first-party, anonymous analytics (visit_start / visit_end). See /privacy. */}
        <AnalyticsProvider />
        {/* ZP-503: the menu's content for the header and the landing feed. */}
        <ShellMenuProvider menu={menu}>
          <LookNote />
          <StorefrontFrame
            skipLink={
              <a
                href="#main"
                className="sf-focus sf-label sr-only z-50 bg-brand-ink px-4 py-4 text-brand-cream focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:inline-flex focus:min-h-11 focus:items-center"
              >
                Skip to content
              </a>
            }
            design={pages ? currentBrand().design : undefined}
            header={pages ? <CatalogueHeader homeHref={shell.homeHref} links={menu.collections.map(({ label, href }) => ({ label, href }))} /> : <SimpleTopBar homeHref={shell.homeHref} />}
            footer={pages ? <CatalogueFooter /> : null}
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
      <MetaPixel pixelId={pixel.pixelId} nonce={nonce} />
    </>
  ) : (
    tree
  );
}
