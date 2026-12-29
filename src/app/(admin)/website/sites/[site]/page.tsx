import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { SiteEditor } from './SiteEditor';

export default async function SitePage({ params }: { params: Promise<{ site: string }> }) {
  if (!(await hasWebsites())) notFound();
  return <SiteEditor siteId={(await params).site} />;
}
