import { notFound } from 'next/navigation';
import { hasWebsites } from '@/lib/websites/service';
import { parseIdParam } from '@/lib/website/validation';
import { EditProduct } from './EditProduct';

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseIdParam((await params).id);
  if (!id || !(await hasWebsites())) notFound();
  return <EditProduct id={id} />;
}
