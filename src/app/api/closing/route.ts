import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { authorize } from '@/lib/api-auth';
import { getDayClosing, getDayClosingSummary, createOrUpdateDayClosing, dayFacts } from '@/lib/closing';
import { isShopDay } from '@/lib/shop-day';
import { shopToday } from '@/lib/shop-day-db';

const NOT_A_DAY = 'Choose the day as YYYY-MM-DD.';

export async function GET(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  try {
    const { searchParams } = new URL(request.url);
    const dateStr = searchParams.get('date');
    // ZP-1125: a shop day (YYYY-MM-DD). Without one: today on the server's shop day, never the browser's.
    if (dateStr && !isShopDay(dateStr)) return NextResponse.json({ error: NOT_A_DAY }, { status: 400 });
    const day = dateStr || await shopToday(prisma);
    const facts = await dayFacts(day);
    
    // Attempt to get existing closing record
    let closing = await getDayClosing(day);
    
    // If not closed/created yet, generate summary data for presentation
    if (!closing) {
      const summary = await getDayClosingSummary(day);
      return NextResponse.json({ ...summary, status: 'DRAFT', ...facts });
    }
    
    return NextResponse.json({ ...closing, ...facts });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  try {
    const body = await request.json();
    
    const { dateStr, actualCountedCash, stockNotes, signOffName, closingNotes } = body;
    if (dateStr && !isShopDay(dateStr)) return NextResponse.json({ error: NOT_A_DAY }, { status: 400 });
    const day: string = dateStr || await shopToday(prisma);
    
    const closing = await createOrUpdateDayClosing(day, {
      actualCountedCash: actualCountedCash !== undefined ? Number(actualCountedCash) : undefined,
      stockNotes,
      signOffName,
      closingNotes,
      createdBy: session.username
    });
    
    return NextResponse.json(closing);
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
