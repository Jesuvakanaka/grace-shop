"use client";

import { guideTitle } from "@/lib/storefront/feed-guide";
import { useBrand } from "@/components/BrandProvider";
import { hasPages } from "@/lib/brand";
import Link from "next/link";
import { createContext, useContext, useId, useState, type ReactNode, type RefObject } from "react";
import { useSiteBase } from "@/components/storefront/SiteBase";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import type { MenuModel } from "@/lib/storefront/menu-model";
import { Wordmark } from "./Brand";
import { cn } from "./cn";
import { InstallAppRow } from "./InstallAppRow";
import { ListCount } from "./list/ListButtons";
import { SearchLink } from "./search/SearchLink";
import { ChevronDownIcon, CloseIcon, SearchIcon, WhatsAppIcon, WhatsAppLogoIcon } from "./icons";
import { SocialIcons } from "./SocialIcons";
import type { NavItem, SocialLink } from "./types";
import { VisitDetails } from "./VisitDetails";

const iconButton =
  "sf-focus inline-flex h-11 w-11 items-center justify-center rounded-[2px] text-brand-ink transition-colors duration-200 hover:bg-brand-ink/5";

const rowClass =
  "sf-focus flex min-h-[52px] w-full items-center justify-between gap-4 rounded-[2px] border-b border-brand-ink/10! text-left text-[13px] font-medium uppercase tracking-[0.18em] text-brand-ink";

// ---------------------------------------------------------------- context

const MenuContext = createContext<MenuModel | null>(null);

/**
 * ZP-503: the menu's data for every storefront page. The site layout wraps
 * the pages in it (getMenuData(), cached reads only), so the header's menu
 * and the landing feed's menu (ZP-500, which has no header) show the same
 * content without the feed passing it down.
 */
export function ShellMenuProvider({ menu, children }: { menu: MenuModel; children: ReactNode }) {
  return <MenuContext.Provider value={menu}>{children}</MenuContext.Provider>;
}

/** ZP-1673: the search page, or null on a website without one. */
export const useListHref = (): string | null => useContext(MenuContext)?.listHref ?? null;
export const useSearchHref = (): string | null => useContext(MenuContext)?.searchHref ?? null;

// ----------------------------------------------------------------- dialog

type ShellMenuDialogProps = {
  dialogRef: RefObject<HTMLDialogElement | null>;
  id: string;
  /** Used only without a ShellMenuProvider (plain link list). */
  nav: NavItem[];
  /** Used only without a ShellMenuProvider; the provider's general-enquiry link wins. */
  whatsappHref?: string | null;
  social?: SocialLink[];
  /** href of the current page, for aria-current. */
  current?: string;
  /** Runs when the dialog closes (Esc, close button or a link). */
  onClose: () => void;
  /** ZP-514: the section open when the menu opens (/about, /visit land here). */
  section?: "about" | "visit" | null;
  /** ZP-514 review F2: changes each time the menu opens for a section, so it is expanded again. */
  sectionKey?: number;
  /** ZP-514 review F1: runs before the menu closes because one of its links is followed. */
  onFollowLink?: () => void;
};

/**
 * The storefront menu (ZP-487, redesigned in ZP-503 to match the flip-feed
 * design). A native modal <dialog>: full-screen cream, the rest of the page
 * inert, Esc closes it. The opener calls dialogRef.current.showModal() and
 * returns focus to its button in onClose. Content: close + wordmark,
 * "Collections" (New in and each category with its number of looks, all
 * opening the landing feed at that collection), About VYRA and Visit us
 * (expanding rows), How to use VYRA (replays the guide), Install the app,
 * Chat on WhatsApp, WEAR DIFFERENT., the social icons and a quiet Staff sign in.
 */
export function ShellMenuDialog({
  dialogRef,
  id,
  nav,
  whatsappHref,
  social = [],
  current,
  onClose,
  section = null,
  sectionKey = 0,
  onFollowLink,
}: ShellMenuDialogProps) {
  const menu = useContext(MenuContext);
  // ZP-514: our own close controls also run onClose at once (the URL follows without
  // waiting for the dialog's close event; onClose must be idempotent).
  const closeMenu = () => {
    const dialog = dialogRef.current;
    if (!dialog?.open) return;
    dialog.close();
    onClose();
  };
  // A link inside the menu: let the owner settle the URL first (its own navigation must win).
  const followLink = () => {
    onFollowLink?.();
    closeMenu();
  };
  return (
    <dialog
      ref={dialogRef}
      id={id}
      aria-label="Menu"
      onClose={onClose}
      className="sf-dialog bg-brand-cream text-brand-ink backdrop:bg-brand-cream"
    >
      <div className="mx-auto flex min-h-full w-full max-w-[560px] flex-col">
        <div className="grid h-[58px] shrink-0 grid-cols-[44px_1fr_44px] items-center gap-2 px-2">
          <button type="button" className={iconButton} aria-label="Close menu" onClick={closeMenu}>
            <CloseIcon />
          </button>
          <Wordmark className="h-[18px] w-auto justify-self-center" title="" />
        </div>
        {menu ? (
          // Keyed by the section: opening on About / Visit us starts with that row expanded.
          <MenuContent key={`${section ?? "none"}:${sectionKey}`} menu={menu} onNavigate={followLink} section={section} />
        ) : (
          <FallbackNav nav={nav} whatsappHref={whatsappHref} social={social} current={current} onNavigate={followLink} />
        )}
      </div>
    </dialog>
  );
}

function MenuContent({ menu, onNavigate, section }: { menu: MenuModel; onNavigate: () => void; section: "about" | "visit" | null }) {
  const brand = useBrand();
  const base = useSiteBase();
  return (
    <>
      {menu.searchHref ? (
        <div className="px-6 pt-2">
          <SearchLink href={menu.searchHref} onNavigate={onNavigate} className={rowClass}>
            Search products
            <SearchIcon className="h-[18px] w-[18px]" />
          </SearchLink>
        </div>
      ) : null}
      <nav aria-labelledby="sf-menu-collections" className="px-6 pt-[18px]">
        <h2 id="sf-menu-collections" className="pb-1.5 text-[11px] font-medium uppercase tracking-[0.2em] text-brand-olive-700">
          {hasPages(brand) ? "Products" : "Collections"}
        </h2>
        <ul className="flex flex-col">
          {menu.collections.map((c) => (
            <li key={c.id}>
              <Link
                href={c.href}
                onClick={onNavigate}
                className="sf-focus flex min-h-[52px] items-center justify-between gap-4 rounded-[2px] border-b border-brand-ink/10! font-serif text-[30px] font-medium leading-[1.1] text-brand-ink hover:text-brand-olive-700"
              >
                {c.label}
                {c.count ? (
                  <span className="font-sans text-xs font-normal tracking-[0.1em] text-brand-ink-soft">{c.count}</span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex flex-col px-6 pt-[26px]">
        {/* ZP-514: the About and Visit us pages live here now (/about and /visit open the menu on them). */}
        {menu.about ? (
          <Disclosure label={`About ${brand.name}`} sectionId="about" defaultOpen={section === "about"}>
            {menu.about.headline ? (
              <p className="m-0 font-serif text-2xl font-medium leading-tight text-brand-ink">{menu.about.headline}</p>
            ) : null}
            {menu.about.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- settings picture (public URL)
              <img
                src={menu.about.imageUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="my-1 block aspect-[4/5] w-full max-w-[320px] rounded-[2px] bg-brand-cream-200 object-cover"
              />
            ) : null}
            {menu.about.paragraphs.map((p, i) => (
              <p key={i} className="m-0 whitespace-pre-line text-sm leading-relaxed text-brand-ink-soft">
                {p}
              </p>
            ))}
          </Disclosure>
        ) : null}

        {menu.visit ? (
          <Disclosure label="Visit us" sectionId="visit" defaultOpen={section === "visit"}>
            <VisitDetails visit={menu.visit} />
            {menu.mapHref && menu.mapHref !== menu.visit.directionsHref ? (
              <a
                href={menu.mapHref}
                target="_blank"
                rel="noopener noreferrer"
                className="sf-focus sf-label inline-flex min-h-11 w-fit items-center rounded-[2px] text-brand-ink underline decoration-brand-ink/30 underline-offset-4 hover:decoration-brand-ink"
              >
                Open the map<span className="sr-only"> (opens in a new tab)</span>
              </a>
            ) : null}
          </Disclosure>
        ) : null}

        {brand.terms ? (
          <Link href={sitePath(base, SITE_ROUTES.terms)} onClick={onNavigate} className={rowClass}>
            Paying and exchanges
          </Link>
        ) : null}

        {menu.listHref ? (
          <Link href={menu.listHref} onClick={onNavigate} className={rowClass}>
            Your list
            <ListCount />
          </Link>
        ) : null}

        {menu.guideHref ? (
          <Link href={menu.guideHref} onClick={onNavigate} className={rowClass}>
            {guideTitle(brand.name)}
            <HandIcon />
          </Link>
        ) : null}

        <InstallAppRow className={rowClass} />

        {menu.whatsappHref ? (
          <a
            href={menu.whatsappHref}
            className="sf-focus mt-[22px] flex min-h-[52px] items-center justify-center gap-2.5 rounded-[2px] bg-brand-olive px-6 text-[13px] font-medium uppercase tracking-[0.14em] text-white transition-colors duration-200 hover:bg-brand-olive-700"
          >
            <WhatsAppLogoIcon className="h-5 w-5 shrink-0" />
            Chat on WhatsApp
          </a>
        ) : null}
      </div>

      {/* ZP-508: the shop rating, between WhatsApp and the tagline; only once approved reviews exist. */}
      {menu.shopRating ? (
        <div className="mx-6 mt-6 flex items-center gap-3 rounded-[2px] bg-brand-cream-100 px-4 py-3.5 text-[13px] text-brand-ink-soft">
          <span aria-hidden="true" className="font-serif text-[34px] font-semibold leading-none text-brand-ink">
            {menu.shopRating.average}
          </span>
          <span className="flex flex-col gap-0.5">
            <span aria-hidden="true" className="tracking-[0.06em] text-brand-olive-700">
              {menu.shopRating.stars}
            </span>
            <span>{menu.shopRating.line}</span>
          </span>
        </div>
      ) : null}

      <div className="mt-auto flex flex-col items-center gap-3 px-6 pb-7 pt-8">
        <p className="text-xs font-medium uppercase tracking-[0.26em]">{menu.tagline}</p>
        {menu.social.length > 0 ? <SocialIcons social={menu.social} tone="light" className="justify-center" /> : null}
        {menu.loginHref ? (
          // A plain link: the back office is a separate app, not a storefront page.
          <a
            href={menu.loginHref}
            className="sf-focus inline-flex min-h-11 items-center rounded-[2px] text-xs text-brand-ink-soft underline decoration-brand-ink/25 underline-offset-4 hover:text-brand-ink"
          >
            Staff sign in
          </a>
        ) : null}
      </div>
    </>
  );
}

/** An expanding row: the button says whether it is open; the panel follows it. */
function Disclosure({
  label,
  children,
  defaultOpen = false,
  sectionId,
}: {
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
  /** data-menu-section: the feed scrolls to and focuses this row when it opens the menu on it. */
  sectionId?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <div>
      <button
        type="button"
        data-menu-section={sectionId}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={rowClass}
      >
        {label}
        <ChevronDownIcon className={cn("sf-motion h-[18px] w-[18px] transition-transform duration-200", open && "rotate-180")} />
      </button>
      <div id={panelId} hidden={!open} className="flex flex-col gap-2 py-3.5">
        {open ? children : null}
      </div>
    </div>
  );
}

function HandIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 9.5V4a2 2 0 0 0-4 0v10" />
      <path d="M14 10V9a2 2 0 0 0-4 0v1" />
      <path d="M18 11v-1a2 2 0 0 0-4 0" />
      <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-6-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
    </svg>
  );
}

/** Without a provider (should not happen on storefront pages): the plain nav links. */
function FallbackNav({
  nav,
  whatsappHref,
  social,
  current,
  onNavigate,
}: {
  nav: NavItem[];
  whatsappHref?: string | null;
  social: SocialLink[];
  current?: string;
  onNavigate: () => void;
}) {
  return (
    <>
      <nav aria-label="Main" className="px-6 pt-[18px]">
        <ul className="flex flex-col">
          {nav.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={item.href === current ? "page" : undefined}
                className="sf-focus flex min-h-[52px] items-center rounded-[2px] border-b border-brand-ink/10! font-serif text-[30px] font-medium text-brand-ink"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto flex flex-col items-center gap-4 px-6 pb-7 pt-8">
        {whatsappHref ? (
          <a href={whatsappHref} className="sf-focus sf-label-lg inline-flex min-h-11 items-center gap-3 rounded-[2px] text-brand-ink">
            <WhatsAppIcon className="h-6 w-6" />
            Chat on WhatsApp
          </a>
        ) : null}
        {social.length > 0 ? <SocialIcons social={social} tone="light" className="justify-center" /> : null}
      </div>
    </>
  );
}
