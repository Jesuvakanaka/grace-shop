"use client";

// ZP-1673: a link that is counted, as the feed counts its own.
import type { ReactNode } from "react";
import { track } from "@/lib/analytics/client";

type Props = { type: "whatsapp_enquire" | "call"; screen: "shop" | "visit" | "about" | "other"; href: string; className?: string; children: ReactNode };

export const TrackLink = ({ type, screen, href, className, children }: Props) => (
  <a href={href} className={className} onClick={() => track(type, { screen })}>
    {children}
  </a>
);
