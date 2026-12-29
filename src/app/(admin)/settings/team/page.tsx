import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { YourTeam } from './YourTeam';

// ZP-1552: the owner says who helps in the shop and what each may do. Only where one server runs several businesses.
export const dynamic = 'force-dynamic';

export default function TeamPage() {
  if (!currentBusiness()) notFound();
  return <YourTeam />;
}
