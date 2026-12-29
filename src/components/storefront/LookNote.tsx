"use client";

// ZP-1673: shown while the owner tries a design on their own website. A full page load ends it, so every part changes back.
import { useBrand } from "@/components/BrandProvider";

export function LookNote() {
  const { trying, notOpen } = useBrand();
  if (!trying) return null;
  return (
    <div role="note" data-look-note="" className={"look-note z-50 flex items-center justify-center gap-x-3 bg-[#1e1e1e] text-white"}>
      <p className="m-0 text-[13px] leading-snug">{notOpen ? 'Only you see this website. It is not open yet.' : 'Only you see this. It is not saved yet.'}</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the server in front of the app answers this address */}
      <a href="/?look=off" className="sf-focus inline-flex min-h-11 shrink-0 items-center px-2 text-[13px] font-semibold text-white underline underline-offset-4">Stop</a>
    </div>
  );
}
