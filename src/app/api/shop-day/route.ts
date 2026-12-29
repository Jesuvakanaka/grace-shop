// ZP-1125: today's shop day on the server, so every screen starts on the same day the money is counted on
// (between 00:00 and 02:00 in Harare the browser's UTC date would still be yesterday).
import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { authorize } from '@/lib/api-auth';
import { formatShopDay, shopDayDate } from '@/lib/shop-day';
import { getShopCalendar, shopToday } from '@/lib/shop-day-db';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const today = await shopToday(prisma);
    const cal = await getShopCalendar(prisma);
    const closing = await prisma.dayClosing.findUnique({ where: { closingDate: shopDayDate(today) }, select: { status: true } });
    return NextResponse.json({ today, label: formatShopDay(today), harareFrom: cal.harareFrom, closed: closing?.status === 'CLOSED' });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal Server Error' }, { status: 500 });
  }
}
