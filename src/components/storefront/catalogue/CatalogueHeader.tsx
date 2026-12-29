"use client";

// ZP-1673: the top of every page of the designs with ordinary pages: menu, name, search, the customer's list, and on a
// computer the categories. Technology puts the search box in it, Classic the name in the middle.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useRef } from "react";
import { useBrand } from "@/components/BrandProvider";
import { isClassic } from "@/lib/brand";
import { cn } from "../cn";
import { MenuIcon, SearchIcon } from "../icons";
import { Wordmark } from "../Brand";
import { ListCount } from "../list/ListButtons";
import { SearchLink } from "../search/SearchLink";
import { ShellMenuDialog, useListHref, useSearchHref } from "../ShellMenu";
import { SearchBox } from "./SearchBox";

const icon = "sf-focus inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[2px] text-brand-ink hover:bg-brand-ink/5";

export function CatalogueHeader({ homeHref, links }: { homeHref: string; links: { label: string; href: string }[] }) {
  const brand = useBrand();
  const pathname = usePathname();
  const searchHref = useSearchHref();
  const listHref = useListHref();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  // The search page has its own box, which searches while you type.
  const box = searchHref && pathname !== searchHref ? searchHref : null;
  const classic = isClassic(brand);
  const magnifier = box ? (
    <SearchLink href={box} label="Search products" className={cn(icon, classic ? null : "lg:hidden")}>
      <SearchIcon className="h-[22px] w-[22px]" />
    </SearchLink>
  ) : null;
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-brand-ink/10! bg-brand-cream/95 backdrop-blur-sm" data-testid="shop-header">
        <div className={cn("mx-auto h-14 max-w-[1200px] items-center gap-1 px-2 sm:px-4 lg:h-[72px] lg:gap-3", classic ? "grid grid-cols-[minmax(92px,1fr)_minmax(0,auto)_minmax(92px,1fr)]" : "flex")}>
          <div className="flex shrink-0 items-center">
            <button ref={opener} type="button" className={icon} aria-label="Menu" aria-haspopup="dialog" aria-controls={dialogId} onClick={() => dialog.current?.showModal()}>
              <MenuIcon />
            </button>
            {classic ? magnifier : null}
          </div>
          <Link href={homeHref} aria-label={`${brand.name}, front page`} className={cn("sf-focus flex min-h-11 min-w-0 items-center rounded-[2px] text-brand-ink", classic ? "justify-center" : "flex-1 lg:max-w-[260px] lg:flex-none")}>
            <Wordmark title="" />
          </Link>
          {classic ? null : box ? <SearchBox href={box} className="mx-auto hidden w-full max-w-[560px] lg:block" /> : <span className="hidden flex-1 lg:block" />}
          {classic ? null : magnifier}
          {listHref ? (
            <Link href={listHref} className="sf-focus inline-flex min-h-11 shrink-0 items-center gap-1.5 justify-self-end rounded-[2px] px-2.5 text-sm font-medium text-brand-ink hover:bg-brand-ink/5" data-testid="shop-list">
              Your list
              <ListBadge />
            </Link>
          ) : null}
        </div>
        {links.length > 1 ? (
          <nav aria-label="Categories" className="mx-auto hidden max-w-[1200px] px-6 lg:block">
            <ul className={cn("m-0 flex list-none flex-wrap gap-x-6 p-0", classic && "justify-center gap-x-9")}>
              {links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} aria-current={pathname === l.href ? "page" : undefined} className="sf-focus inline-flex min-h-11 items-center border-b-2 border-transparent! text-sm font-medium text-brand-ink hover:text-brand-olive-700 aria-[current=page]:border-brand-olive!">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>
      <ShellMenuDialog dialogRef={dialog} id={dialogId} nav={[]} onClose={() => opener.current?.focus({ preventScroll: true })} />
    </>
  );
}

const ListBadge = () => (
  <span className="rounded-full bg-brand-ink px-1.5 text-xs leading-5 text-brand-cream-50 empty:hidden">
    <ListCount />
  </span>
);
