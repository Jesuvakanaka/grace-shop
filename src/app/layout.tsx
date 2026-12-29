import { BrandProvider } from "@/components/BrandProvider";
import { isVyra } from "@/lib/brand";
import { requestBrand } from "@/lib/request-brand";
import { shadesOf } from "@/lib/websites/colours";
import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Jost } from "next/font/google";
import "./globals.css";

// VYRA type: high-contrast serif for headings, geometric sans for body and labels.
const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-cormorant",
  display: "swap",
});

const jost = Jost({
  subsets: ["latin"],
  variable: "--font-jost",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const { name } = await requestBrand();
  return {
    title: `${name} - Stock, Cash & Credit`,
    description: `${name} business control: stock, cash, debtors, creditors and daily operations.`,
    applicationName: name,
    appleWebApp: { title: name },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { colours } = await requestBrand();
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: colours ? shadesOf(colours).button : "#5F7A1F",
  };
}

// ZP-485: shared shell only (html, fonts, globals.css). Each front door adds its
// own wrapper: src/app/(admin)/layout.tsx (session, login screen, admin chrome)
// and src/app/site/layout.tsx (public storefront, no session fetch).
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const brand = await requestBrand();
  return (
    // ZP-543: suppressHydrationWarning (this element's own attributes only): on
    // storefront pages an inline script sets data-feed-view(-test) on <html>
    // before hydration (src/components/storefront/feed/FeedView.tsx).
    <html lang="en" className={`${jost.variable} ${cormorant.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased min-h-screen">
        {isVyra(brand) ? children : <BrandProvider brand={brand}>{children}</BrandProvider>}
      </body>
    </html>
  );
}
