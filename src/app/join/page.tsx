import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { Join } from './Join';

// ZP-1552: an invited person chooses a password. Outside the back office, because they cannot sign in yet. Only where one
// server runs several businesses.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function JoinPage() {
  if (!currentBusiness()) notFound();
  return <Join />;
}
