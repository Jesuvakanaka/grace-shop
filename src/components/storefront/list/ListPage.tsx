"use client";

// ZP-982: the customer's list: change sizes and numbers, take things off, then send one WhatsApp message.
import { isFinished } from "@/lib/websites/variants";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics/client";
import type { WhatsAppContactSettings } from "@/lib/site-settings/whatsapp";
import { changeLine, goneWords, lineId, lineState, listHref, listTotal, mustChooseAgain, QUANTITY_MAX, removeLine, type FullLine, type ListLine, type ListProduct } from "@/lib/storefront/enquiry-list";
import { loadListAction } from "@/lib/storefront/enquiry-list-actions";
import { cn } from "../cn";
import { WhatsAppLogoIcon } from "../icons";
import { ASK_FOR_PRICE, formatPriceUsd } from "../product";
import { ImageFrame, StorefrontImg } from "../StorefrontImage";
import { saveList, useList } from "./use-list";

const solid = "sf-focus inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-[2px] px-6 text-[15px] font-medium";
const outline = "sf-focus inline-flex min-h-12 items-center justify-center rounded-[2px] border border-brand-ink/30! bg-white px-5 text-sm font-medium text-brand-ink hover:border-brand-ink!";
const quiet = "sf-focus inline-flex min-h-11 items-center text-sm font-medium text-brand-ink-soft underline underline-offset-4 hover:text-brand-ink";
const field = "sf-focus min-h-11 rounded-[2px] border border-brand-ink/25! bg-white px-2 text-base text-brand-ink";

export function ListPage({ contacts, moreHref }: { contacts: WhatsAppContactSettings; moreHref: string }) {
  const list = useList();
  const [products, setProducts] = useState<Record<string, ListProduct> | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [gone, setGone] = useState<(string | undefined)[]>([]);
  const [removed, setRemoved] = useState<{ line: ListLine; at: number; name: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wanted = list === null ? null : [...new Set(list.map((l) => l.slug))].sort().join(",");

  useEffect(() => {
    if (!wanted) return;
    let on = true;
    loadListAction(wanted.split(",")).then(
      (found) => {
        if (!on) return;
        setFailed(false);
        setProducts((p) => ({ ...p, ...found }));
        const missing = wanted.split(",").filter((s) => !found[s]);
        if (missing.length) {
          // ZP-1673: said by name, so the customer knows which one went (one name for a product, however many of its sizes were listed).
          let names: (string | undefined)[] = [];
          saveList((l) => { names = missing.map((slug) => l.find((x) => x.slug === slug)?.name); return l.filter((x) => !missing.includes(x.slug)); });
          setGone((g) => [...g, ...names]);
        }
      },
      () => on && setFailed(true),
    );
    return () => { on = false; };
  }, [wanted, attempt]);

  const lines: FullLine[] = (list ?? []).flatMap((line) => (products?.[line.slug] ? [{ line, product: products[line.slug] }] : []));
  const ready = list !== null && lines.length === list.length;
  const href = ready ? listHref(contacts, lines) : null;
  const total = listTotal(lines);

  const remove = ({ line, product }: FullLine) => {
    setRemoved({ line, at: list!.findIndex((l) => lineId(l) === lineId(line)), name: product.name });
    saveList((l) => removeLine(l, line));
    heading.current?.focus();
  };
  const putBack = () => {
    if (removed) saveList((l) => [...l.slice(0, removed.at), removed.line, ...l.slice(removed.at)]);
    setRemoved(null);
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-16 pt-6 sm:px-6">
      <h1 ref={heading} tabIndex={-1} className="m-0 font-head text-2xl font-medium outline-none">Your list</h1>
      <div aria-live="polite">
        {gone.length ? <p className="m-0 mt-3 rounded-[2px] bg-brand-cream-50 px-4 py-3 text-sm" data-testid="list-gone">{goneWords(gone)}</p> : null}
        {removed ? (
          <p className="m-0 mt-3 flex flex-wrap items-center justify-between gap-x-4 rounded-[2px] bg-brand-cream-50 px-4 py-1 text-sm">
            <span className="min-w-0 break-words py-2">{removed.name} is off your list.</span>
            <button type="button" className={quiet} onClick={putBack} data-testid="list-undo">Put it back</button>
          </p>
        ) : null}
      </div>

      {list?.length === 0 ? (
        <div className="py-12 text-center" data-testid="list-empty">
          <p className="m-0 text-lg font-medium">Nothing here yet</p>
          <p className="mx-auto mt-2 max-w-[36ch] text-sm leading-relaxed text-brand-ink-soft">Open a product and press “Add to list”. Then ask about everything in one WhatsApp message.</p>
          <Link href={moreHref} className={cn(solid, "mt-5 bg-brand-ink text-brand-cream-50")}>Look at the products</Link>
        </div>
      ) : failed ? (
        <div className="py-12 text-center">
          <p className="m-0 text-sm">We could not load your list. Check your internet. Nothing is lost.</p>
          <button type="button" className={cn(outline, "mt-4")} onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Try again</button>
        </div>
      ) : !ready ? (
        <p className="m-0 py-12 text-center text-sm text-brand-ink-soft">Getting your list…</p>
      ) : (
        <>
          <ul className="m-0 mt-4 list-none p-0" data-testid="list-lines">
            {lines.map((l) => <Line key={lineId(l.line)} full={l} onRemove={() => remove(l)} />)}
          </ul>
          {total !== null ? (
            <p className="m-0 flex items-baseline justify-between py-4 text-lg font-medium" data-testid="list-total"><span>Total</span><span>{formatPriceUsd(total)}</span></p>
          ) : (
            <p className="m-0 py-4 text-sm text-brand-ink-soft">We will tell you the total on WhatsApp.</p>
          )}
          {href ? (
            <>
              {/* A plain link, as everywhere on the website: phones hand it to the WhatsApp app. One tap is one enquiry. */}
              <a href={href} onClick={() => track("whatsapp_enquire", { screen: "other" })} className={cn(solid, "w-full bg-brand-olive-700 text-white")} data-testid="list-send">
                <WhatsAppLogoIcon className="h-5 w-5 shrink-0" />Send on WhatsApp
              </a>
              <p className="m-0 mt-2 text-center text-xs leading-relaxed text-brand-ink-soft">You can read the message before you send it. This is a question, not an order.</p>
            </>
          ) : mustChooseAgain(lines) ? (
            <p className="m-0 rounded-[2px] border border-brand-ink/25! bg-white px-4 py-3 text-sm" role="status" data-testid="list-must-choose">Something on your list is not available any more. Choose again where it is marked, or remove it. Then you can send your list.</p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Link href={moreHref} className={outline}>Add more products</Link>
            <button type="button" className={quiet} onClick={() => { setRemoved(null); setGone([]); saveList(() => []); heading.current?.focus(); }} data-testid="list-clear">Empty the list</button>
          </div>
        </>
      )}
    </div>
  );
}

function Line({ full: { line, product: p }, onRemove }: { full: FullLine; onRemove: () => void }) {
  const chosen = lineState(line, p);
  const change = (patch: Partial<Omit<ListLine, "slug">>) => saveList((l) => changeLine(l, line, patch));
  const id = lineId(line);
  const said = chosen.price && formatPriceUsd(chosen.price.usd), price = said && (chosen.price!.kind === "from" ? `From ${said}` : said);
  // ZP-982: what was chosen and cannot be had any more is said, and stays chosen until the customer decides.
  const goneWords = chosen.gone.map((g) => g.replace(/^(Size|Colour) /, (m) => m.toLowerCase())).join(" and ");
  const pick = (label: string, value: string | null, options: string[], set: (v: string | null) => void, out: string[] = []) => (
    <label className="flex flex-col gap-1 text-xs text-brand-ink-soft">
      {label}
      <select value={value ?? ""} onChange={(e) => set(e.target.value || null)} className={cn(field, "pr-7")}>
        <option value="">{label === "Size" && chosen.gone.some((g) => g.startsWith("Size")) || label === "Colour" && chosen.gone.some((g) => g.startsWith("Colour")) ? "Choose again" : "Not sure yet"}</option>
        {options.map((o) => <option key={o} value={o} disabled={out.includes(o)}>{out.includes(o) ? `${o} (sold out)` : o}</option>)}
      </select>
    </label>
  );
  const step = "sf-focus flex h-11 w-11 items-center justify-center text-xl disabled:opacity-30";
  return (
    <li className="flex gap-3 border-b border-brand-ink/10! py-4" data-testid="list-line">
      <Link href={p.href} className="sf-focus block w-20 shrink-0 self-start" tabIndex={-1} aria-hidden="true">
        <ImageFrame ratio="4 / 5" className="rounded-[2px]">{p.image ? <StorefrontImg image={{ ...p.image, alt: "" }} decorative sizes="80px" /> : null}</ImageFrame>
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div>
          <Link href={p.href} className="sf-focus break-words text-[15px] font-medium leading-snug text-brand-ink hover:underline">{p.name.replace(/(\d) (GB|TB)\b/g, "$1\u00a0$2")}</Link>
          {chosen.gone.length ? null : <p className="m-0 mt-0.5 text-[15px]" data-testid="list-line-price">{price ?? ASK_FOR_PRICE}{price && line.quantity > 1 ? <span className="text-brand-ink-soft"> each</span> : null}</p>}
          {chosen.mustChoose ? (
            <p className="m-0 mt-1 rounded-[2px] bg-brand-cream-50 px-3 py-2 text-sm" role="status" data-testid="list-line-gone">
              You chose {goneWords}. That is not available any more. Choose again below, or{" "}
              <button type="button" className="sf-focus underline underline-offset-2" onClick={() => change({ ...(chosen.gone.some((g) => g.startsWith("Size")) ? { size: null } : {}), ...(chosen.gone.some((g) => g.startsWith("Colour")) ? { colour: null } : {}) })} data-testid="list-line-ask-anyway">ask without choosing</button>.
            </p>
          ) : null}
          {p.availability === "SOLD_OUT" ? <p className="m-0 text-sm text-brand-ink-soft">Sold out now. We will ask when it is back.</p> : p.preOrder ? <p className="m-0 text-sm text-brand-ink-soft">{p.preOrder}</p> : null}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {p.sizes.length ? pick("Size", chosen.size, p.sizes, (size) => change({ size }), p.sizes.filter((s) => isFinished("size", s, chosen.colour, p))) : null}
          {p.colours.length > 1 ? pick("Colour", chosen.colour, p.colours, (colour) => change({ colour }), p.colours.filter((c) => isFinished("colour", c, chosen.size, p))) : null}
          <div className="flex flex-col gap-1 text-xs text-brand-ink-soft">
            <span id={`${id}-n`}>How many</span>
            <div role="group" aria-labelledby={`${id}-n`} className="flex items-center rounded-[2px] border border-brand-ink/25! bg-white text-brand-ink">
              <button type="button" className={step} aria-label="One less" disabled={line.quantity <= 1} onClick={() => change({ quantity: line.quantity - 1 })}>−</button>
              <span aria-live="polite" className="min-w-6 text-center text-base">{line.quantity}</span>
              <button type="button" className={step} aria-label="One more" disabled={line.quantity >= QUANTITY_MAX} onClick={() => change({ quantity: line.quantity + 1 })}>+</button>
            </div>
          </div>
          <button type="button" className={cn(quiet, "ml-auto")} onClick={onRemove} aria-label={`Remove ${p.name}`}>Remove</button>
        </div>
      </div>
    </li>
  );
}
