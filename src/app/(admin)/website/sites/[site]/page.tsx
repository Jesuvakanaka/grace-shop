import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { SiteEditor } from './SiteEditor';

export default async function SitePage({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ product?: string | string[] }> }) {
  if (!(await hasWebsites())) notFound();
  return <SiteEditor siteId={(await params).site} openProduct={Number((await searchParams).product) || null} />;
}
