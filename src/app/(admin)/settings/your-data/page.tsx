import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { YourData } from './YourData';

// ZP-1558: the owner downloads everything about the business. Only where one server runs several businesses.
export const dynamic = 'force-dynamic';

export default function YourDataPage() {
  if (!currentBusiness()) notFound();
  return <YourData />;
}
