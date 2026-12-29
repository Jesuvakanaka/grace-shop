"use client";

// ZP-1673: a product in a grid: search results, categories and the Technology design's front page.
import Link from "next/link";
import { useBrand } from "@/components/BrandProvider";
import { isTechnology } from "@/lib/brand";
import type { ProductCardData } from "@/lib/storefront/technology";
import { cn } from "../cn";
import { AddCardToList } from "../list/ListButtons";
import { ImageFrame, StorefrontImg } from "../StorefrontImage";
import { unbroken, wholePhoto } from "./look";

export function ProductCard({ card, eager, onOpen }: { card: ProductCardData; eager: boolean; onOpen?: () => void }) {
  const whole = isTechnology(useBrand());
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <Link href={card.href} prefetch={false} onClick={onOpen} className="sf-focus flex flex-1 flex-col gap-1 rounded-[2px] text-brand-ink" data-testid="search-card">
        <ImageFrame ratio={whole ? "1 / 1" : "4 / 5"} className="rounded-[2px]">
          {card.image ? <StorefrontImg image={card.image} eager={eager} highPriority={false} fit={whole ? "contain" : "cover"} className={whole ? wholePhoto : undefined} sizes="(min-width: 1024px) 220px, (min-width: 640px) 30vw, 46vw" /> : null}
          {card.badge ? <span className={cn("absolute left-2 top-2 rounded-[2px] px-2 py-1 text-[11px] font-semibold leading-none", whole ? "bg-brand-ink text-brand-cream-50" : "bg-brand-cream-50 text-brand-ink")}>{card.badge}</span> : null}
        </ImageFrame>
        <span className="mt-1 break-words text-[15px] leading-snug">{unbroken(card.name)}</span>
        {card.facts ? <span className="text-[13px] leading-snug text-brand-ink-soft">{card.facts}</span> : null}
        <span className="text-base font-semibold">{card.price}</span>
      </Link>
      <AddCardToList slug={card.slug} name={card.name} />
    </li>
  );
}
