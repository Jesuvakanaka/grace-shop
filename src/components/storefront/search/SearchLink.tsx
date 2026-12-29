"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { isPlainClick } from "@/lib/storefront/feed-sheet";
import { returnToSearch } from "./last-search";

/** ZP-1673: opens the search page, on the customer's last results when there are any. */
export function SearchLink({ href, className, label, onNavigate, children }: { href: string; className: string; label?: string; onNavigate?: () => void; children: ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      aria-label={label}
      className={className}
      onClick={(e) => {
        onNavigate?.();
        if (!isPlainClick(e)) return;
        const to = returnToSearch(href);
        if (to === href) return;
        e.preventDefault();
        router.push(to, { scroll: false });
      }}
    >
      {children}
    </Link>
  );
}
