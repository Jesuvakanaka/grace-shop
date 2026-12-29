import type { ReactNode } from 'react';
import { HasWebsitesProvider } from '@/components/WebsiteTabs';
import { hasWebsites } from '@/lib/websites/service';

export default async function WebsiteLayout({ children }: { children: ReactNode }) {
  return (await hasWebsites()) ? <HasWebsitesProvider>{children}</HasWebsitesProvider> : children;
}
