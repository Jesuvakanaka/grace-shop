import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@/components/storefront";
import { currentBrand, currentBusiness } from "@/lib/business-context";
import prisma from "@/lib/db";

// ZP-980: how customers pay, get their things and change them, as the owner wrote it for this website. A single shop has no such page.
export function generateMetadata(): Metadata {
  return { title: "Paying and exchanges", description: `How to pay, collect and exchange at ${currentBrand().name}.` };
}

export default async function TermsPage() {
  const business = currentBusiness();
  if (!business) notFound();
  const site = await prisma.website.findFirst({ where: business.site ? { id: business.site.id } : { wholeCatalogue: true }, select: { terms: true } });
  if (!site?.terms.trim()) notFound();
  return (
    <Container className="py-14 sm:py-16 lg:py-24">
      <article className="mx-auto flex max-w-[44rem] flex-col gap-8">
        <header className="flex flex-col gap-5">
          <span className="sf-rule" aria-hidden="true" />
          <h1 className="sf-display text-balance">Paying and exchanges</h1>
        </header>
        <p className="sf-body whitespace-pre-line break-words text-brand-ink-soft">{site.terms}</p>
      </article>
    </Container>
  );
}
