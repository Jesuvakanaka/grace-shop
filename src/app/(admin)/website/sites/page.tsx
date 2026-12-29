import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { SitesList } from './SitesList';

export default async function SitesPage() {
  if (!(await hasWebsites())) notFound();
  return <SitesList />;
}
