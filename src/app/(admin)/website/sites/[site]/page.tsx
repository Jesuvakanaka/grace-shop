import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { SiteEditor } from './SiteEditor';

export default async function SitePage({ params, searchParams }: { params: Promise<{ site: string }>; searchParams: Promise<{ product?: string | string[]; q?: string | string[] }> }) {
  if (!(await hasWebsites())) notFound();
  const { product, q } = await searchParams;
  return <SiteEditor siteId={(await params).site} openProduct={Number(product) || null} search={typeof q === 'string' ? q : ''} />;
}
