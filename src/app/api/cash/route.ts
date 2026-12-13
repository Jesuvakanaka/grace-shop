import { cashBreakdown } from '@/lib/cash-breakdown';
import { WebsiteError } from '@/lib/website/http';
import { NextResponse } from 'next/server';
import { getOrCreateCashPosition, updateCashFields } from '@/lib/cash';
import { authorize } from '@/lib/api-auth';
import { isShopDay } from '@/lib/shop-day';

const NOT_A_DAY = 'Choose the day as YYYY-MM-DD.';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const url = new URL(request.url);
    const dateStr = url.searchParams.get('date');
    if (!dateStr) return NextResponse.json({ error: 'date is required' }, { status: 400 });
    // ZP-1125: a shop day (YYYY-MM-DD), not a moment: the server knows which instants belong to it.
    if (!isShopDay(dateStr)) return NextResponse.json({ error: NOT_A_DAY }, { status: 400 });
    const position = await getOrCreateCashPosition(dateStr);
    return NextResponse.json({ ...position, ...await cashBreakdown(dateStr) });
  } catch (error: any) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const body = await request.json();
    const { date, fields } = body;
    if (!date || !fields) {
      return NextResponse.json({ error: 'date and fields are required' }, { status: 400 });
    }
    if (!isShopDay(date)) return NextResponse.json({ error: NOT_A_DAY }, { status: 400 });
    const updated = await updateCashFields(date, fields);
    return NextResponse.json({ ...updated, ...await cashBreakdown(date) });
  } catch (error: any) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
