"use client";

// ZP-495: what a visitor on slow internet sees while the page's program is still coming. Vyra's websites only.
import { useEffect, useState } from "react";
import { WhatsAppLogoIcon } from "../icons";
import type { FeedItem } from "@/lib/storefront/feed";
import { FeedPhoto } from "./FeedPhoto";

/** Ends the first quiet moments: the photos further down may load (see QUIET_CSS). At load, or at the first touch. */
export function FeedQuiet() {
  useEffect(() => {
    const done = () => { document.documentElement.dataset.feedMore = ""; };
    if (document.readyState === "complete") return done();
    const events = ["load", "pointerdown", "touchstart", "wheel", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, done, { once: true, passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, done));
  }, []);
  // The photos of the third look and further take the line first, and the page answers the finger later. So they wait.
  return <style href="feed-quiet" precedence="default">{"@media (scripting:enabled){html:not([data-feed-more]) [data-feed-later]>.sf-scroll-x{content-visibility:hidden}}"}</style>;
}

/**
 * A shared link opens the feed on that piece with its details. Before the program is there, the server's page would show
 * the first piece of the feed: another one. So the piece itself stands over it, with its words and the way to ask.
 */
export function FirstLook({ item, price, description }: { item: FeedItem; price: string; description: string | null }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const until = Date.now() + 3000;
    const timer = setInterval(() => {
      if (Date.now() < until && !document.querySelector("dialog.vy-details-sheet[open]")) return;
      clearInterval(timer);
      setGone(true);
    }, 100);
    return () => clearInterval(timer);
  }, []);
  const photo = item.images[0];
  return (
    <section aria-labelledby="piece-summary-title" data-testid="first-look" className={gone ? "sr-only" : "fixed inset-0 z-40 bg-[#2a2a26] desk:sr-only"}>
      {photo && !gone ? <FeedPhoto image={photo} eager highPriority sizes="100vw" /> : null}
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-2 rounded-t-[16px] bg-brand-cream-50 px-5 pb-6 pt-6 text-brand-ink">
        {item.category ? <p className="m-0 text-[13px] font-medium uppercase tracking-[0.18em] text-brand-olive-700">{item.category}</p> : null}
        <h2 id="piece-summary-title" className="m-0 font-serif text-[26px] font-semibold leading-[1.1] text-balance">{item.name}</h2>
        <p className="m-0 text-lg">{price}</p>
        {description ? <p className="m-0 line-clamp-3 whitespace-pre-line text-sm leading-[1.6] text-brand-ink-soft">{description}</p> : null}
        {item.enquireHref && !gone ? (
          <a href={item.enquireHref} rel="nofollow" className="sf-focus mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-[2px] bg-brand-olive px-6 text-[15px] font-medium text-white">
            <WhatsAppLogoIcon className="h-5 w-5 shrink-0" />
            Ask on WhatsApp
          </a>
        ) : null}
      </div>
    </section>
  );
}
