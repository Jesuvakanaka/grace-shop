import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { billingSetup } from '@/lib/plans/bills';
import { Bill } from './Bill';

// ZP-1676: one bill from Vyra, and its receipt once it is paid.
export const dynamic = 'force-dynamic';

export default async function BillPage({ params }: { params: Promise<{ number: string }> }) {
  if (!currentBusiness() || !billingSetup()) notFound();
  return <Bill number={(await params).number} />;
}
