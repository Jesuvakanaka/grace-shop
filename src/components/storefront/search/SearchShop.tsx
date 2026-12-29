"use client";

// ZP-1673: search, filters and results. What is chosen lives in the address; the server answers from its cached catalogue.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useBrand } from "@/components/BrandProvider";
import { EMPTY_SEARCH, FACETS, filterCount, parseSearch, SEARCH_SORTS, SEARCH_STEP, SEARCH_TEXT_MAX, searchString, type SearchQuery, type SearchResult, type SearchSort } from "@/lib/storefront/search";
import { cn } from "../cn";
import { CloseIcon, SearchIcon, WhatsAppLogoIcon } from "../icons";
import { ImageFrame, StorefrontImg } from "../StorefrontImage";
import { AddCardToList, ListPill } from "../list/ListButtons";
import { rememberSearch, takeReturnPlace } from "./last-search";

export type SearchCard = { slug: string; name: string; href: string; price: string; badge: string | null; facts: string; image: { src: string; srcSet: string; alt: string } | null };
type Options = Omit<SearchResult, "products">;
type Props = Options & {
  path: string;
  initial: SearchQuery;
  shown: number;
  total: number;
  nothingToSell: boolean;
  cards: SearchCard[];
  whatsappHref: string | null;
};

const TYPING_MS = 300;
const LONG_LIST = 8;
const label = "text-[13px] font-medium text-brand-ink";
const box = "sf-focus min-h-11 w-full rounded-[2px] border border-brand-ink/25! bg-white px-3 text-base text-brand-ink";
const outline = "sf-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-[2px] border border-brand-ink/25! bg-white px-4 text-sm font-medium text-brand-ink hover:border-brand-ink!";
const solid = "sf-focus inline-flex min-h-12 items-center justify-center gap-2 rounded-[2px] bg-brand-ink px-6 text-sm font-medium text-brand-cream-50";
const count = (n: number) => `${n} ${n === 1 ? "product" : "products"}`;
const same = (a: SearchQuery, b: SearchQuery) => searchString(a) === searchString(b);

export function SearchShop({ path, initial, shown, total, nothingToSell, cards, whatsappHref, ...options }: Props) {
  const router = useRouter();
  const brand = useBrand();
  const [query, setQuery] = useState(initial);
  const [prices, setPrices] = useState({ min: initial.min === null ? "" : String(initial.min), max: initial.max === null ? "" : String(initial.max) });
  const [busy, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const sortId = useId();

  useEffect(() => {
    const y = takeReturnPlace();
    if (y !== null) requestAnimationFrame(() => window.scrollTo(0, y));
    return () => clearTimeout(timer.current);
  }, []);

  const go = (next: SearchQuery, wait = 0, show = SEARCH_STEP) => {
    setQuery(next);
    clearTimeout(timer.current);
    const send = () => {
      if (show === SEARCH_STEP && window.scrollY > 0) window.scrollTo(0, 0);
      startTransition(() => router.replace(path + searchString(next, show), { scroll: false }));
    };
    if (wait) timer.current = setTimeout(send, wait);
    else send();
  };
  const setPrice = (patch: Partial<typeof prices>) => {
    const next = { ...prices, ...patch };
    setPrices(next);
    const { min, max } = parseSearch(next);
    go({ ...query, min, max }, TYPING_MS * 2);
  };
  const clear = (q: string) => {
    setPrices({ min: "", max: "" });
    go({ ...EMPTY_SEARCH, q, sort: query.sort });
  };

  const on = filterCount(query);
  // A reply for an older choice may still be on the screen while the next one is on its way.
  const waiting = busy || !same(query, initial);
  const chips = chosenChips(query, options);
  const takeOff = (next: SearchQuery) => {
    if (next.min === null && next.max === null) setPrices({ min: "", max: "" });
    go(next);
  };
  const filters = <Filters query={query} options={options} prices={prices} onPrice={setPrice} onChange={(next) => go(next)} />;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-16 pt-5 sm:px-6">
      <h1 className="sr-only">Search {brand.name}</h1>
      <form role="search" action={path} onSubmit={(e) => { e.preventDefault(); go(query); (document.activeElement as HTMLElement | null)?.blur(); }}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-brand-ink-soft" />
          <input
            type="search"
            name="q"
            aria-label="Search products"
            placeholder="Name, brand or model"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={SEARCH_TEXT_MAX}
            value={query.q}
            onChange={(e) => go({ ...query, q: e.target.value }, TYPING_MS)}
            className={cn(box, "min-h-12 pl-11 pr-12 [&::-webkit-search-cancel-button]:hidden")}
            data-testid="search-box"
          />
          {query.q ? (
            <button type="button" aria-label="Clear the search words" className="sf-focus absolute right-0.5 top-0.5 flex h-11 w-11 items-center justify-center" onClick={() => go({ ...query, q: "" })}>
              <CloseIcon className="h-5 w-5" />
            </button>
          ) : null}
        </div>
      </form>

      {nothingToSell ? (
        <Nothing title="No products here yet" text="Please come back soon, or ask us what we have." whatsappHref={whatsappHref} />
      ) : (
        <div className="mt-4 lg:grid lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-8">
          <aside aria-label="Filters" className="hidden lg:block">
            {filters}
          </aside>
          <section aria-labelledby={titleId}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" className={cn(outline, "lg:hidden")} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()} data-testid="search-filters">
                Filters{on ? ` (${on})` : ""}
              </button>
              <div className="flex items-center gap-2 lg:order-2">
                <label htmlFor={sortId} className="sr-only">Order</label>
                <select id={sortId} value={query.sort} onChange={(e) => go({ ...query, sort: e.target.value as SearchSort })} className={cn(box, "w-auto pr-8 text-sm")} data-testid="search-sort">
                  {Object.entries(SEARCH_SORTS).filter(([k]) => k === "newest" || options.hasPrices).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <h2 id={titleId} aria-live="polite" className="m-0 w-full font-sans text-sm font-normal text-brand-ink-soft lg:order-1 lg:w-auto" data-testid="search-count">
                {waiting ? "Searching…" : count(total)}
              </h2>
            </div>
            {chips.length ? (
              <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0" aria-label="Chosen filters">
                {chips.map((c) => (
                  <li key={c.key}>
                    <button type="button" onClick={() => takeOff(c.without)} aria-label={`Remove ${c.label}`} className="sf-focus inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand-ink/25! bg-white px-3.5 text-sm text-brand-ink">
                      {c.label}
                      <CloseIcon className="h-4 w-4" />
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" onClick={() => clear(query.q)} className="sf-focus inline-flex min-h-11 items-center px-2 text-sm font-medium text-brand-olive-700 underline underline-offset-4">Clear all</button>
                </li>
              </ul>
            ) : null}

            {cards.length ? (
              <>
                <ul aria-busy={waiting} className={cn("m-0 mt-4 grid list-none grid-cols-2 gap-x-3 gap-y-6 p-0 transition-opacity sm:grid-cols-3 sm:gap-x-5 xl:grid-cols-4", waiting && "opacity-50")} data-testid="search-results">
                  {cards.map((c, i) => <Card key={c.slug} card={c} eager={i < 4} />)}
                </ul>
                {total > cards.length ? (
                  <div className="mt-8 flex justify-center">
                    <button type="button" disabled={waiting} className={outline} onClick={() => go(query, 0, shown + SEARCH_STEP)} data-testid="search-more">
                      {busy ? "Loading…" : `Show ${Math.min(SEARCH_STEP, total - cards.length)} more`}
                    </button>
                  </div>
                ) : null}
              </>
            ) : waiting ? null : (
              <Nothing
                title="Nothing matches"
                text={on ? "Try fewer filters or other words, or ask us. We may be able to help." : "Check the spelling or try fewer words, or ask us. We may be able to help."}
                whatsappHref={whatsappHref}
                reset={() => clear("")}
              />
            )}
          </section>
        </div>
      )}

      <ListPill className="fixed bottom-[max(env(safe-area-inset-bottom),16px)] right-4 z-30" />

      <dialog ref={dialog} aria-label="Filters" className="sf-dialog bg-brand-cream text-brand-ink" onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
        <div className="flex h-full flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-brand-ink/10! py-1.5 pl-5 pr-2">
            <p className="m-0 text-lg font-medium">Filters</p>
            <button type="button" aria-label="Close filters" className="sf-focus flex h-11 w-11 items-center justify-center" onClick={() => dialog.current?.close()}>
              <CloseIcon />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{filters}</div>
          <div className="flex shrink-0 gap-3 border-t border-brand-ink/10! px-5 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
            {on ? <button type="button" className={cn(outline, "min-h-12")} onClick={() => clear(query.q)}>Clear all</button> : null}
            <button type="button" className={cn(solid, "flex-1")} onClick={() => dialog.current?.close()} data-testid="search-show">
              {waiting ? "Searching…" : total ? `Show ${count(total)}` : "Nothing matches"}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

function Card({ card, eager }: { card: SearchCard; eager: boolean }) {
  return (
    <li className="flex min-w-0 flex-col gap-2">
      <Link href={card.href} prefetch={false} onClick={rememberSearch} className="sf-focus flex flex-1 flex-col gap-1 rounded-[2px] text-brand-ink" data-testid="search-card">
        <ImageFrame ratio="4 / 5" className="rounded-[2px]">
          {card.image ? <StorefrontImg image={card.image} eager={eager} highPriority={false} sizes="(min-width: 1024px) 220px, (min-width: 640px) 30vw, 46vw" /> : null}
          {card.badge ? <span className="absolute left-2 top-2 rounded-[2px] bg-brand-cream-50 px-2 py-1 text-[11px] font-semibold leading-none text-brand-ink">{card.badge}</span> : null}
        </ImageFrame>
        <span className="mt-1 break-words text-[15px] leading-snug">{card.name.replace(/(\d) (GB|TB)\b/g, "$1\u00a0$2")}</span>
        {card.facts ? <span className="text-[13px] leading-snug text-brand-ink-soft">{card.facts}</span> : null}
        <span className="text-base font-semibold">{card.price}</span>
      </Link>
      <AddCardToList slug={card.slug} name={card.name} />
    </li>
  );
}

function Nothing({ title, text, whatsappHref, reset }: { title: string; text: string; whatsappHref: string | null; reset?: () => void }) {
  return (
    <div className="mx-auto flex max-w-[420px] flex-col items-center gap-4 py-14 text-center" data-testid="search-nothing">
      <p className="m-0 text-xl font-medium">{title}</p>
      <p className="m-0 text-sm leading-relaxed text-brand-ink-soft">{text}</p>
      <div className="flex flex-wrap justify-center gap-3">
        {reset ? <button type="button" className={cn(solid)} onClick={reset} data-testid="search-reset">Show all products</button> : null}
        {whatsappHref ? <a href={whatsappHref} className={cn(outline, "min-h-12")}><WhatsAppLogoIcon className="h-5 w-5" />Ask on WhatsApp</a> : null}
      </div>
    </div>
  );
}

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}
/** One tick on or off, in whichever list it belongs to. */
function toggle(query: SearchQuery, facet: (typeof FACETS)[number], value: string): SearchQuery {
  if (facet === "ram" || facet === "storage") return { ...query, [facet]: toggled(query[facet], Number(value)) };
  return { ...query, [facet]: toggled<string>(query[facet], value) };
}

/** Each choice, with the search as it is without it. */
function chosenChips(query: SearchQuery, options: Options) {
  const chips = options.facets.flatMap(({ facet, options: list }) =>
    list.filter((o) => (query[facet] as (string | number)[]).map(String).includes(o.value)).map((o) => ({
      key: `${facet}:${o.value}`,
      label: facet === "ram" ? `${o.label} memory` : facet === "storage" ? `${o.label} storage` : o.label,
      without: toggle(query, facet, o.value),
    })));
  const { min, max } = query;
  if (min !== null || max !== null) {
    chips.push({ key: "price", label: min !== null && max !== null ? `$${Math.min(min, max)} to $${Math.max(min, max)}` : min !== null ? `$${min} or more` : `$${max} or less`, without: { ...query, min: null, max: null } });
  }
  if (query.warranty) chips.push({ key: "warranty", label: "With warranty", without: { ...query, warranty: false } });
  if (query.available) chips.push({ key: "available", label: "In stock", without: { ...query, available: false } });
  return chips;
}

function Filters({ query, options, prices, onPrice, onChange }: { query: SearchQuery; options: Options; prices: { min: string; max: string }; onPrice: (p: Partial<{ min: string; max: string }>) => void; onChange: (next: SearchQuery) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-6">
      {options.hasPrices ? (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={cn(label, "mb-2")}>Price (US$)</legend>
          <div className="grid grid-cols-2 gap-3">
            {(["min", "max"] as const).map((k) => (
              <div key={k}>
                <label htmlFor={`${id}-${k}`} className="mb-1 block text-xs text-brand-ink-soft">{k === "min" ? "From" : "Up to"}</label>
                <input id={`${id}-${k}`} inputMode="decimal" autoComplete="off" value={prices[k]} onChange={(e) => onPrice({ [k]: e.target.value })} className={box} data-testid={`search-${k}`} />
              </div>
            ))}
          </div>
        </fieldset>
      ) : null}
      {options.facets.map((f) => (
        <FacetList key={f.facet} title={f.label} options={f.options} chosen={(query[f.facet] as (string | number)[]).map(String)} onToggle={(v) => onChange(toggle(query, f.facet, v))} />
      ))}
      {options.hasWarranty || options.hasSoldOut ? (
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className={cn(label, "mb-1")}>Only show</legend>
          {options.hasSoldOut ? <Tick text="In stock" checked={query.available} onChange={() => onChange({ ...query, available: !query.available })} /> : null}
          {options.hasWarranty ? <Tick text="With warranty" checked={query.warranty} onChange={() => onChange({ ...query, warranty: !query.warranty })} /> : null}
        </fieldset>
      ) : null}
    </div>
  );
}

function FacetList({ title, options, chosen, onToggle }: { title: string; options: { value: string; label: string; count: number }[]; chosen: string[]; onToggle: (value: string) => void }) {
  const [all, setAll] = useState(false);
  const list = all || options.length <= LONG_LIST + 2 ? options : options.filter((o, i) => i < LONG_LIST || chosen.includes(o.value));
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className={cn(label, "mb-1")}>{title}</legend>
      {list.map((o) => <Tick key={o.value} text={o.label} count={o.count} checked={chosen.includes(o.value)} onChange={() => onToggle(o.value)} />)}
      {list.length < options.length ? <button type="button" className="sf-focus min-h-11 text-sm font-medium text-brand-olive-700 underline underline-offset-4" onClick={() => setAll(true)}>Show all {options.length}</button> : null}
    </fieldset>
  );
}

function Tick({ text, count, checked, onChange }: { text: string; count?: number; checked: boolean; onChange: () => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-brand-ink">
      <input type="checkbox" checked={checked} onChange={onChange} className="sf-focus h-5 w-5 shrink-0 accent-brand-olive-700" />
      <span className="min-w-0 flex-1 break-words">{text}</span>
      {count === undefined ? null : <span className="text-[13px] text-brand-ink-soft"><span className="sr-only">, </span>{count}<span className="sr-only"> {count === 1 ? "product" : "products"}</span></span>}
    </label>
  );
}
