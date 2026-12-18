import { posSalesEnabled } from '@/lib/pos/access'
import { revalidateStorefront } from '@/lib/website/revalidate'
import { WebsiteError } from '@/lib/website/http';
import { staffSale } from '@/lib/pos/products';
import { NextResponse } from 'next/server';
import { createSale, DuplicateSaleError, getSales } from '@/lib/sales';
import { authorize } from '@/lib/api-auth';
import { isShopDay } from '@/lib/shop-day';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const url = new URL(request.url);
    const dateStr = url.searchParams.get('date');
    // ZP-1125: a shop day (YYYY-MM-DD); the server decides which moments belong to it.
    if (dateStr && !isShopDay(dateStr)) return NextResponse.json({ error: 'Choose the day as YYYY-MM-DD.' }, { status: 400 });
    const date = dateStr || undefined;
    const sales = await getSales(date);
    return NextResponse.json(auth.session.role === 'OWNER' ? sales : sales.map(staffSale), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'Unable to load sales' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  try {
    const body = await request.json();
    const { saleDate, paymentType, items, customerName, customerPhone, cashAmount, creditAmount, notes, receiptRef } = body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Items array is required' }, { status: 400 });
    }
    if (!paymentType) {
      return NextResponse.json({ error: 'Payment type is required' }, { status: 400 });
    }

    // Allow-listed fields only; createdBy always comes from the session.
    const pilot = posSalesEnabled()
    if (!pilot && (body.register === true || body.tenderCents !== undefined)) throw new WebsiteError(409, 'Register sales are disabled.')
    const newSale = await createSale({
      saleDate: !pilot && saleDate ? new Date(saleDate) : new Date(),
      paymentType,
      items,
      debtorId: body.debtorId,
      newDebtor: body.newDebtor,
      customerName,
      customerPhone,
      cashAmount,
      creditAmount,
      notes,
      receiptRef: typeof receiptRef === 'string' ? receiptRef : null,
      createdBy: session.username,
    }, pilot ? { actor: session, tenderCents: body.tenderCents, requestKey: body.requestKey, basketRevision: body.basketRevision } : undefined);
    revalidateStorefront()
    return NextResponse.json(newSale, { status: 201 });
  } catch (error) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof DuplicateSaleError) return NextResponse.json({ error: error.message, saleId: error.saleId }, { status: 409 });
    return NextResponse.json({ error: 'Unable to record sale' }, { status: 500 });
  }
}
