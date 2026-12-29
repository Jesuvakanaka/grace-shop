import { redirect } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';

// ZP-483: "Website" in the admin nav opens the first website tool.
// The categories page links to Site settings (/website/settings, ZP-486).
export default async function WebsitePage() {
  redirect((await hasWebsites()) ? '/website/sites' : '/website/categories');
}
