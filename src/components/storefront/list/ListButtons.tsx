"use client";

// ZP-982: the ways to the customer's list: add to it from a product or a search result, and open it from anywhere.
import Link from "next/link";
import { addLine, LIST_MAX, sameLine } from "@/lib/storefront/enquiry-list";
import { cn } from "../cn";
import { useEnquiry } from "../product/ProductEnquiry";
import { useListHref } from "../ShellMenu";
import { saveList, useList } from "./use-list";

const button = "sf-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-[2px] border border-brand-ink/30! bg-white px-4 text-sm font-medium text-brand-ink hover:border-brand-ink!";
const link = "sf-focus inline-flex min-h-11 items-center text-sm font-medium text-brand-olive-700 underline underline-offset-4";

function Tick() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

/** On a product's details, with the size and colour that are picked there. */
export function AddToList({ slug, name }: { slug: string; name: string }) {
  const href = useListHref();
  const list = useList();
  const { colour, size } = useEnquiry();
  if (!href || !list) return null;
  const line = { slug, colour, size };
  const inList = list.some((l) => sameLine(l, line));
  const full = list.length >= LIST_MAX;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {inList ? (
        <span className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-brand-ink"><Tick />In your list</span>
      ) : full ? (
        <span className="text-sm text-brand-ink-soft">Your list is full. Send it, or take something off.</span>
      ) : (
        <button type="button" className={cn(button, "flex-1")} onClick={() => saveList((l) => addLine(l, { ...line, name }))} aria-label={`Add ${name} to your list`} data-testid="list-add">Add to list</button>
      )}
      {list.length ? <Link href={href} className={link} data-testid="list-open">See your list ({list.length})</Link> : null}
      {!list.length ? <span className="w-full text-xs text-brand-ink-soft">Ask about several products in one WhatsApp message.</span> : null}
    </div>
  );
}

/** On a search result. A size or colour is chosen later, in the list. */
export function AddCardToList({ slug, name }: { slug: string; name: string }) {
  const href = useListHref();
  const list = useList();
  if (!href) return null;
  if (list?.some((l) => l.slug === slug)) return <Link href={href} className={cn(link, "gap-1.5")} aria-label={`${name} is in your list. See your list`}><Tick />In your list</Link>;
  if (list && list.length >= LIST_MAX) return <Link href={href} className={link}>Your list is full</Link>;
  return <button type="button" disabled={!list} className={cn(button, "w-full px-2")} onClick={() => saveList((l) => addLine(l, { slug, colour: null, size: null, name }))} aria-label={`Add ${name} to your list`} data-testid="list-add-card">Add to list</button>;
}

/** Shown only while there is something in the list. */
export function ListPill({ className }: { className?: string }) {
  const href = useListHref();
  const list = useList();
  if (!href || !list?.length) return null;
  return (
    <Link href={href} className={cn("sf-focus inline-flex min-h-11 items-center rounded-full bg-brand-ink px-4 text-sm font-medium text-brand-cream-50 shadow-[0_2px_12px_rgba(0,0,0,0.3)]", className)} data-testid="list-pill">
      Your list ({list.length})
    </Link>
  );
}

export function ListCount() {
  const list = useList();
  return list?.length ? <span>{list.length}</span> : null;
}
