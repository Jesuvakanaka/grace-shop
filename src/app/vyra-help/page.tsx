import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { ComeIn } from './ComeIn';

// ZP-1557: where somebody of Vyra signs in to help, while the owner allows it. Outside the back office, because they are nobody
// of this shop. Only where one server runs several businesses, and on no website.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function VyraHelpPage() {
  if (!currentBusiness()) notFound();
  return <ComeIn />;
}
