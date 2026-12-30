import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { billingSetup } from '@/lib/plans/bills';
import { Pay } from './Pay';

// ZP-1676: the owner chooses a plan and for how long, sees the price and gets a bill.
export const dynamic = 'force-dynamic';

export default async function PayPage({ searchParams }: { searchParams: Promise<{ bigger?: string }> }) {
  if (!currentBusiness() || !billingSetup()) notFound();
  const { bigger } = await searchParams;
  return <Pay bigger={typeof bigger === 'string' ? bigger : null} />;
}
