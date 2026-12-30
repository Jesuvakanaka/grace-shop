import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ListPage } from "@/components/storefront/list/ListPage";
import { hasSearch, isVyra } from "@/lib/brand";
import { currentBrand } from "@/lib/business-context";
import { SITE_ROUTES, sitePath } from "@/lib/storefront/paths";
import { getShellData } from "@/lib/storefront/shell";

// ZP-982: the customer's own list, asked about in one WhatsApp message. Not on VYRA's own shop.
export function generateMetadata(): Metadata {
  return isVyra(currentBrand()) ? {} : { title: "Your list", robots: { index: false, follow: false } };
}

export default async function Page() {
  const brand = currentBrand();
  if (isVyra(brand)) notFound();
  const shell = await getShellData();
  const { whatsappNumber, enquiryTemplate, generalEnquiryMessage } = shell.settings.contacts;
  return <ListPage contacts={{ whatsappNumber, enquiryTemplate, generalEnquiryMessage, shopName: brand.name }} moreHref={sitePath(shell.base, hasSearch(brand) ? SITE_ROUTES.search : SITE_ROUTES.home)} />;
}
