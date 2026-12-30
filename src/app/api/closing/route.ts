import { cashBreakdown } from '@/lib/cash-breakdown';
import { WebsiteError } from '@/lib/website/http';
import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { authorize } from '@/lib/api-auth';
import { getDayClosing, getDayClosingSummary, createOrUpdateDayClosing, dayFacts, reviewKey, staleCount } from '@/lib/closing';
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
    const facts = { ...await dayFacts(day), ...await cashBreakdown(day) };
    
    const closing = await getDayClosing(day);
    if (closing?.status === 'CLOSED') return NextResponse.json({ ...closing, ...facts });
    const summary = await getDayClosingSummary(day);
    const stale = staleCount(closing, summary);
    const count = !closing ? summary.actualCountedCash : stale === null ? closing.actualCountedCash : null;
    return NextResponse.json({
      ...closing, ...summary, ...facts, status: 'DRAFT', reviewed: reviewKey(summary),
      actualCountedCash: count,
      staleCount: stale,
      cashVariance: count === null ? null : Math.round((count - summary.expectedClosingCash) * 100) / 100,
    });
  } catch (error: any) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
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
      actualCountedCash,
      reviewed: body.reviewed,
      stockNotes,
      signOffName,
      closingNotes,
      createdBy: session.username
    });
    
    return NextResponse.json({ ...closing, ...await cashBreakdown(day), reviewed: reviewKey(closing) });
  } catch (error: any) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
