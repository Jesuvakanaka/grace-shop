"use client";

import { useBrand } from "@/components/BrandProvider";
import Link from "next/link";
import { shopWords } from "@/lib/brand";
import { track } from "@/lib/analytics/client";
import { Wordmark } from "../Brand";

/** The cream end slide: every look seen, back to the first, or visit the store. */
export function FeedEnd({
  empty,
  tabLabel,
  hasWhatsApp,
  visitHref,
  onBackToStart,
}: {
  empty: boolean;
  tabLabel: string;
  hasWhatsApp: boolean;
  visitHref: string;
  onBackToStart: () => void;
}) {
  const brand = useBrand();
  return (
    <div
      role="group"
      aria-labelledby="feed-end-title"
      className="flex h-full snap-start snap-always flex-col items-center justify-center gap-5 bg-brand-cream px-8 text-center text-brand-ink"
    >
      <Wordmark className="h-auto w-[150px]" title="" />
      <p className="m-0 text-xs font-medium uppercase tracking-[0.24em] text-brand-olive-700">{brand.tagline}</p>
      <h2 id="feed-end-title" className="m-0 font-serif text-[34px] font-medium leading-[1.1] text-balance">
        {empty ? (
          shopWords(brand, "New looks are on their way")
        ) : (
          <>
            {shopWords(brand, "You have seen every look in")} <em className="text-brand-olive-700">{tabLabel}</em>
          </>
        )}
      </h2>
      <p className="m-0 text-[15px] leading-relaxed text-brand-ink-soft">
        {hasWhatsApp
          ? shopWords(brand, "New pieces arrive often. Come and try them on, or ask us on WhatsApp.")
          : shopWords(brand, "New pieces arrive often. Come and try them on.")}
      </p>
      <div className="flex w-full max-w-[280px] flex-col gap-2.5">
        {!empty ? (
          <button
            type="button"
            onClick={onBackToStart}
            className="sf-focus min-h-[50px] rounded-[2px] bg-brand-olive text-[13px] font-medium uppercase tracking-[0.16em] text-brand-cream-50 hover:bg-brand-olive-700"
          >
            {shopWords(brand, "Back to the first look")}
          </button>
        ) : null}
        <Link
          href={visitHref}
          onClick={() => track("visit_us", { screen: "feed" })}
          className="sf-focus flex min-h-[50px] items-center justify-center rounded-[2px] border border-brand-ink! text-[13px] font-medium uppercase tracking-[0.16em] text-brand-ink hover:bg-brand-ink hover:text-brand-cream-50"
        >
          Visit our store
        </Link>
      </div>
    </div>
  );
}
