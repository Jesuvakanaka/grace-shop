import db from '@/lib/db';
import { posSalesEnabled, authorizePos } from '@/lib/pos/access';
import { staffProduct } from '@/lib/pos/products';
import { NextResponse } from 'next/server';
import { getAllProducts, createProduct } from '@/lib/products';
import { authorize, OWNER_ONLY } from '@/lib/api-auth';
import { parseWholesaleFields } from '@/lib/validation/product';
import { attachPictureToNewProduct, checkImageUrl } from '@/lib/website/product-image-sync';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    if (posSalesEnabled() && new URL(request.url).searchParams.get('forSale') === '1') {
      const access = await authorizePos(request, 'lookup');
      if (!access.ok) return access.response;
      const products = await db.product.findMany({
        orderBy: { itemNumber: 'asc' },
        select: { id: true, itemNumber: true, productName: true, sellingPriceUsd: true,
          variants: { orderBy: { sku: 'asc' }, select: {
            id: true, sku: true, size: true, colour: true, quantity: true, isDefault: true,
            labelRetiredAt: true, sellingPriceUsd: true,
          } },
        },
      });
      const choices = products.flatMap(p => p.variants
        .filter(v => !v.labelRetiredAt && (!v.isDefault || p.variants.length === 1))
        .map(v => ({
          id: p.id, variantId: v.id, itemNumber: p.itemNumber, currentQuantity: v.quantity,
          productName: [p.productName, v.colour, v.size, v.isDefault ? null : v.sku].filter(Boolean).join(' · '),
          sellingPriceUsd: v.sellingPriceUsd?.toNumber() ?? p.sellingPriceUsd,
        })));
      return NextResponse.json(choices, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const products = await getAllProducts();
    return NextResponse.json(auth.session.role === 'OWNER' ? products : products.map(staffProduct), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Unable to load products' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    const { itemNumber, productName, unitCostRmb, openingQuantity, ...rest } = body;

    if (!itemNumber || !productName || unitCostRmb === undefined || openingQuantity === undefined) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    const wholesale = parseWholesaleFields(body);
    if (!wholesale.ok) return NextResponse.json({ error: wholesale.error }, { status: 400 });
    const image = checkImageUrl(body.imageUrl);
    if (!image.ok) return NextResponse.json({ error: image.error }, { status: 400 });

    const created = await createProduct({
      itemNumber,
      productName,
      unitCostRmb,
      openingQuantity,
      ...rest,
      ...wholesale.data,
      // Last, so a client-supplied createdBy can never override the session user.
      createdBy: session.username,
    });
    // ZP-483: createProduct does not store a picture; store it and create the primary gallery image.
    const newProduct = image.value ? await attachPictureToNewProduct(created.id, image.value) : created;

    return NextResponse.json(newProduct, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal Server Error' }, { status: 500 });
  }
}
