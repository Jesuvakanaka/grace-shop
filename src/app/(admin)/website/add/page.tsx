import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { AddProduct } from './AddProduct';

export default async function AddProductPage({ searchParams }: { searchParams: Promise<{ site?: string | string[] }> }) {
  if (!(await hasWebsites())) notFound();
  const { site } = await searchParams;
  return <AddProduct from={typeof site === 'string' ? site : null} />;
}
