import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { YourPlan } from './YourPlan';

// ZP-1558: until when each website is paid, and how to stop one. Only where one server runs several businesses.
export const dynamic = 'force-dynamic';

export default function YourPlanPage() {
  if (!currentBusiness()) notFound();
  return <YourPlan />;
}
