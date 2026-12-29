"use client";

import { usePathname, useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import type { Design } from "@/lib/brand";
import { frameHeightFix } from "@/lib/storefront/feed";
import { FEED_PAGE_ATTR, isFeedFrame } from "@/lib/storefront/product-landing";

/**
 * Samsung Internet and some Android Chrome versions size 100dvh / 100svh /
 * 100vh taller than the area left by their bottom toolbar or gesture bar,
 * which cuts off the bottom of the feed (the swipe hint, caption, rail). After
 * mount and on every viewport change, compare the frame with what is really
 * visible (visualViewport.height when not pinch-zoomed, else innerHeight) and,
 * only when the frame is taller, pin it to that height (`data-vh` +
 * `--sf-visible-h`). No scroll listeners: resize events only.
 */
function useVisibleViewportHeight(active: boolean, pathname: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    // Review: the home frame, or a page frame whose main holds the feed (FEED_PAGE_ATTR).
    if (!el || !(active || el.querySelector(`[${FEED_PAGE_ATTR}]`))) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const vv = window.visualViewport;
        // Measure with the CSS height (without a previous fix).
        el.removeAttribute("data-vh");
        const fix = frameHeightFix({
          frameHeight: el.getBoundingClientRect().height,
          innerHeight: window.innerHeight,
          visualHeight: vv?.height ?? null,
          visualScale: vv?.scale ?? 1,
        });
        if (fix === null) return;
        el.style.setProperty("--sf-visible-h", `${fix}px`);
        el.setAttribute("data-vh", "");
      });
    };
    check();
    window.addEventListener("resize", check);
    window.visualViewport?.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", check);
      window.visualViewport?.removeEventListener("resize", check);
    };
  }, [active, pathname]);
  return ref;
}

/**
 * ZP-500: the storefront layout's frame, with a layout flag for the landing
 * page. useSelectedLayoutSegment() (called from src/app/site/layout.tsx) is
 * null on the storefront home (/site, or / on a storefront host), and also
 * while the segment's 404 boundary renders, so the pathname must be a home
 * path too ("/site" or "/": the server may see the rewritten "/site" where
 * the browser shows "/", and both count as home, so the server and client
 * render the same frame and nothing flashes).
 *
 * Home: the full-screen flip feed, so no header and no footer, and the frame
 * is exactly one small viewport high with no document scroll (the feed
 * scrolls inside itself; on iOS the URL bar then never collapses or jumps).
 * Every other page (ZP-514: privacy, the review form, the 404): the simple
 * top bar and main.
 */
export function StorefrontFrame({
  skipLink,
  header,
  footer = null,
  design,
  children,
}: {
  skipLink: ReactNode;
  /** ZP-514: the simple top bar of the pages that are not the feed. */
  header: ReactNode;
  /** ZP-1673: the designs with ordinary pages have a footer. */
  footer?: ReactNode;
  /** Set for a design with ordinary pages, its home page too. */
  design?: Design;
  children: ReactNode;
}) {
  const segment = useSelectedLayoutSegment();
  const pathname = usePathname();
  const home = !design && isFeedFrame({ segment, pathname });
  const frameRef = useVisibleViewportHeight(home, pathname);
  if (home) {
    return (
      // The visible viewport: 100dvh, else 100svh, else 100vh (.sf-feed-frame in
      // globals.css), corrected from JS where the browser still makes it taller
      // than what is on screen (useVisibleViewportHeight).
      <div ref={frameRef} className="sf-feed-frame overflow-hidden bg-brand-cream text-brand-ink">
        {skipLink}
        <main id="main" tabIndex={-1} className="h-full focus:outline-none">
          {children}
        </main>
      </div>
    );
  }
  return (
    // ZP-512 review: a page that renders the feed (/p/<slug>) marks it with
    // FEED_PAGE_ATTR; .sf-page:has([data-feed-page]) (globals.css) then makes this
    // the full-screen feed frame and hides the header and footer, in the server
    // HTML too. A /p/<unknown> 404 has no feed, so it keeps them.
    <div ref={frameRef} data-design={design} className="sf-page flex min-h-screen flex-col bg-brand-cream text-brand-ink">
      {skipLink}
      <div className="sf-page-chrome">{header}</div>
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {children}
      </main>
      {footer}
    </div>
  );
}
