"use client";

// ZP-1673: the ways to ask about one product. On a phone the main button stays at the bottom of the screen.
import type { ReactNode } from "react";
import Link from "next/link";
import { useEffect } from "react";
import { useBrand } from "@/components/BrandProvider";
import { track } from "@/lib/analytics/client";
import { enquiryEvent } from "@/lib/storefront/tracking";
import { cn } from "../cn";
import { PhoneIcon, WhatsAppLogoIcon } from "../icons";
import { PinIcon, ShareIcon } from "../feed/feed-icons";
import { useEnquiry } from "../product/ProductEnquiry";
import { useShare } from "../product/useShare";

const main = "sf-focus min-h-[52px] flex-1 items-center justify-center gap-2.5 rounded-[2px] bg-brand-olive px-4 text-[15px] font-medium text-white hover:bg-brand-olive-700";
const side = "sf-focus inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[2px] border border-brand-ink/30! bg-white px-3 text-sm font-medium text-brand-ink hover:border-brand-ink!";

function MainButton({ visitHref, className }: { visitHref: string; className?: string }) {
  const { href, label, slug, soldOut, size, colour } = useEnquiry();
  if (!href) return <Link href={visitHref} onClick={() => track("visit_us", { screen: "product" })} className={cn(main, className ?? "inline-flex")}><PinIcon className="h-5 w-5 shrink-0" />Visit us</Link>;
  const ask = () => {
    const e = enquiryEvent({ soldOut, screen: "product", size, colour });
    track(e.type, { slug: slug ?? undefined, ...e.props });
  };
  // A plain link: a phone hands it to the WhatsApp app.
  return <a href={href} onClick={ask} className={cn(main, className ?? "inline-flex")} data-testid="product-ask"><WhatsAppLogoIcon className="h-5 w-5 shrink-0" />{label}</a>;
}

export function BuyBox({ name, shareUrl, callHref, visitHref }: { name: string; shareUrl: string | null; callHref: string | null; visitHref: string }) {
  const brand = useBrand();
  const { slug } = useEnquiry();
  const { status, share } = useShare();
  const onShare = async () => {
    const how = await share(shareUrl!, `${name} – ${brand.name}`);
    if (how === "native" || how === "copy") track("share", { slug: slug ?? undefined, method: how, screen: "product" });
  };
  return (
    <div className="flex flex-col gap-3">
      <MainButton visitHref={visitHref} className="hidden w-full lg:inline-flex" />
      {callHref || shareUrl ? (
        <div className="flex gap-3">
          {callHref ? <a href={callHref} onClick={() => track("call", { slug: slug ?? undefined, screen: "product" })} className={side}><PhoneIcon className="h-5 w-5" />Call</a> : null}
          {shareUrl ? <button type="button" onClick={() => void onShare()} className={side}><ShareIcon className="h-5 w-5" />Share</button> : null}
        </div>
      ) : null}
      <p role="status" className="m-0 break-words text-sm text-brand-ink-soft empty:hidden">
        {status === "copied" ? "Link copied. Paste it anywhere to share." : status === "failed" ? `Copy this link: ${shareUrl}` : ""}
      </p>
    </div>
  );
}

export function StickyAsk({ price, visitHref }: { price: ReactNode; visitHref: string }) {
  return (
    <div className="sticky bottom-0 z-30 flex items-center gap-4 border-t border-brand-ink/10! bg-brand-cream-50 px-4 pb-[max(env(safe-area-inset-bottom),10px)] pt-2.5 lg:hidden" data-testid="product-bar">
      <span className="max-w-[38%] text-lg font-semibold leading-tight">{price}</span>
      <MainButton visitHref={visitHref} />
    </div>
  );
}

/** The address this page load began on; a product opened there came from a link outside the shop. */
let landed: string | null = null;

export function ProductSeen({ slug }: { slug: string }) {
  useEffect(() => {
    landed ??= new URL(performance.getEntriesByType("navigation")[0]?.name ?? location.href).pathname;
    const shared = landed === location.pathname;
    landed = "";
    track("look_view", { slug });
    track("product_open", { slug, from: shared ? "shared" : "shop" });
  }, [slug]);
  return null;
}
