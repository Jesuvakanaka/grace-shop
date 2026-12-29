"use client";

// ZP-1673: the photos of a product: swipe or tap the small ones; tap the big one to look closely.
import { useEffect, useRef, useState } from "react";
import { useBrand } from "@/components/BrandProvider";
import { isClassic } from "@/lib/brand";
import { track } from "@/lib/analytics/client";
import type { PublicVideo } from "@/lib/storefront";
import { photoProps } from "@/lib/storefront/tracking";
import { cn } from "../cn";
import { CloseIcon, ExpandIcon } from "../icons";
import { ImageFrame, StorefrontImg } from "../StorefrontImage";

type Photo = { src: string; srcSet: string; alt: string };

export function Gallery({ slug, name, photos, video }: { slug: string; name: string; photos: Photo[]; video: PublicVideo | null }) {
  // Classic shops show clothes and shoes worn or standing: a tall frame wastes no room around them.
  const classic = isClassic(useBrand());
  const ratio = classic ? "4 / 5" : "1 / 1";
  const strip = useRef<HTMLUListElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(0);
  const [close, setClose] = useState(false); // twice as big
  const pane = useRef<HTMLDivElement>(null);
  // Bigger starts in the middle, where the product is.
  useEffect(() => {
    const el = pane.current;
    if (close && el) el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2);
  }, [close]);
  const total = photos.length + (video ? 1 : 0);

  const seen = (i: number) => {
    if (i === at || i < 0 || i >= total) return;
    setAt(i);
    const props = photoProps(photos, i);
    if (props) track("photo_view", { slug, ...props });
  };
  const show = (i: number) => {
    seen(i);
    const el = strip.current;
    el?.scrollTo({ left: i * el.clientWidth, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const open = (i: number) => {
    seen(i);
    setClose(false);
    dialog.current?.showModal();
    track("gallery_zoom", { slug, index: i + 1 });
  };
  const big = photos[Math.min(at, photos.length - 1)];

  if (!total) return <ImageFrame ratio={ratio} className="rounded-[2px]" />;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="gallery">
      <div className="relative">
        <ul
          ref={strip}
          aria-label={`Photos of ${name}`}
          onScroll={(e) => { const { scrollLeft, clientWidth } = e.currentTarget; if (clientWidth && Math.abs(scrollLeft / clientWidth - Math.round(scrollLeft / clientWidth)) < 0.05) seen(Math.round(scrollLeft / clientWidth)); }}
          className="m-0 flex list-none snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-[2px] p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {photos.map((p, i) => (
            <li key={p.src} className="w-full shrink-0 snap-center">
              <button type="button" onClick={() => open(i)} aria-label={`Look closely at photo ${i + 1} of ${photos.length}`} className="sf-focus block w-full cursor-zoom-in">
                <ImageFrame ratio={ratio}>
                  <StorefrontImg image={p} eager={i === 0} fit="contain" className={classic ? "bg-brand-cream" : "bg-white"} sizes="(min-width: 1024px) 560px, 100vw" />
                </ImageFrame>
              </button>
            </li>
          ))}
          {video ? (
            <li className="w-full shrink-0 snap-center">
              <ImageFrame ratio={ratio}>
                <video controls playsInline muted preload="none" poster={video.poster} src={video.src} aria-label={`Video of ${name}`} onPlay={() => track("video_start", { slug })} className="absolute inset-0 h-full w-full bg-white object-contain" />
              </ImageFrame>
            </li>
          ) : null}
        </ul>
        {at < photos.length ? <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-brand-ink shadow-[0_1px_6px_rgba(0,0,0,0.2)]"><ExpandIcon /></span> : null}
        {total > 1 ? <span className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-medium text-brand-ink" aria-live="polite">{at + 1} of {total}</span> : null}
      </div>
      {total > 1 ? (
        <ul className="m-0 flex list-none gap-2 overflow-x-auto p-0.5" aria-label="Choose a photo">
          {[...photos, ...(video ? [{ src: video.poster, srcSet: "", alt: "" }] : [])].map((p, i) => (
            <li key={p.src} className="shrink-0">
              <button type="button" onClick={() => show(i)} aria-current={i === at} aria-label={i < photos.length ? `Photo ${i + 1}` : "Video"} className={cn("sf-focus relative block h-16 w-16 overflow-hidden rounded-[2px] border-2 bg-white", i === at ? "border-brand-ink!" : "border-brand-ink/10!")}>
                <StorefrontImg image={{ src: p.src, srcSet: p.srcSet || undefined, alt: "" }} fit="contain" sizes="64px" />
                {i >= photos.length ? <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-brand-ink/30 text-white">▶</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <dialog ref={dialog} aria-label={`Photo of ${name}`} className="sf-dialog bg-white text-brand-ink" data-testid="gallery-close-up">
        {big ? (
          <div className="flex h-full flex-col">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-brand-ink/10! py-1.5 pl-4 pr-2">
              <button type="button" onClick={() => setClose((v) => !v)} className="sf-focus min-h-11 text-sm font-medium underline underline-offset-4">{close ? "Show the whole photo" : "Make it bigger"}</button>
              <button type="button" aria-label="Close" className="sf-focus flex h-11 w-11 items-center justify-center" onClick={() => dialog.current?.close()}><CloseIcon /></button>
            </div>
            <div ref={pane} className="min-h-0 flex-1 overflow-auto overscroll-contain" tabIndex={0} role="group" aria-label="The photo">
              {/* eslint-disable-next-line @next/next/no-img-element -- storefront photos are served in their own sizes */}
              <img src={big.src} alt={big.alt} onClick={() => setClose((v) => !v)} className={cn("block object-contain", close ? "h-[200%] w-[200%] max-w-none cursor-zoom-out" : "h-full w-full cursor-zoom-in")} />
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
