import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { OwnDetailsEditor } from './OwnDetailsEditor';

export default async function OwnDetailsPage({ params }: { params: Promise<{ site: string }> }) {
  if (!(await hasWebsites())) notFound();
  return <OwnDetailsEditor siteId={(await params).site} />;
}
