"use client";

import { useMemo, useSyncExternalStore } from "react";
import { readList, type ListLine } from "@/lib/storefront/enquiry-list";

// ZP-982: the list lives in this browser, under this website's own address, so two shops can never share one.
const NAME = "sf.list";
const listeners = new Set<() => void>();
/** Used when the browser keeps nothing (private browsing): the list then lasts until the page is closed. */
let memory: string | null = null;

function raw(): string | null {
  try {
    return localStorage.getItem(NAME) ?? memory;
  } catch {
    return memory;
  }
}
function subscribe(changed: () => void) {
  listeners.add(changed);
  window.addEventListener("storage", changed); // another tab
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", changed);
  };
}
export function saveList(change: (list: ListLine[]) => ListLine[]) {
  const next = change(readList(raw()));
  memory = null;
  try {
    if (next.length) localStorage.setItem(NAME, JSON.stringify(next));
    else localStorage.removeItem(NAME);
  } catch {
    memory = JSON.stringify(next);
  }
  listeners.forEach((l) => l());
}

/** The list, or null until the browser has been asked. */
export function useList(): ListLine[] | null {
  const text = useSyncExternalStore(subscribe, () => raw() ?? "[]", () => null);
  return useMemo(() => (text === null ? null : readList(text)), [text]);
}
