import { NextResponse } from 'next/server';
import { getStockMovements } from '@/lib/stock';
import { authorize } from '@/lib/api-auth';
import { isShopDay } from '@/lib/shop-day';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const { searchParams } = new URL(request.url);
    const productIdStr = searchParams.get('productId');
    const startDateStr = searchParams.get('startDate');
    const endDateStr = searchParams.get('endDate');
    
    if (!productIdStr) {
      return NextResponse.json({ error: 'productId is required' }, { status: 400 });
    }
    
    const productId = Number(productIdStr);
    // ZP-1125: shop days (YYYY-MM-DD), so the server decides which moments belong to them.
    for (const d of [startDateStr, endDateStr]) if (d && !isShopDay(d)) return NextResponse.json({ error: 'Choose the days as YYYY-MM-DD.' }, { status: 400 });
    const startDate = startDateStr || undefined;
    const endDate = endDateStr || undefined;
    
    const movements = await getStockMovements(productId, startDate, endDate);
    return NextResponse.json(movements);
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
