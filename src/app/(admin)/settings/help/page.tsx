import { notFound } from 'next/navigation';
import { currentBusiness } from '@/lib/business-context';
import { HelpFromVyra } from './HelpFromVyra';

// ZP-1557: the owner lets Vyra look at the shop for a short time. Only where one server runs several businesses.
export const dynamic = 'force-dynamic';

export default function HelpPage() {
  if (!currentBusiness()) notFound();
  return <HelpFromVyra />;
}
