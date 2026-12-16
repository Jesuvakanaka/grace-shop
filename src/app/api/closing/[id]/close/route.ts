import { storedShopDay } from '@/lib/shop-day';
import { cashBreakdown } from '@/lib/cash-breakdown';
import { WebsiteError } from '@/lib/website/http';
import { NextResponse } from 'next/server';
import { authorize, OWNER_ONLY } from '@/lib/api-auth';
import { closeDayClosing } from '@/lib/closing';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request, OWNER_ONLY);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  try {
    const { id } = await params;
    const body = await request.json();
    
    const { signOffName, actualCountedCash } = body;
    if (!signOffName || actualCountedCash === undefined) {
      return NextResponse.json({ error: 'Missing signOffName or actualCountedCash' }, { status: 400 });
    }

    const closing = await closeDayClosing(
      Number(id),
      signOffName,
      actualCountedCash,
      session.username,
      body.revision, session
    );
    
    return NextResponse.json({ ...closing, ...await cashBreakdown(storedShopDay(closing.closingDate)) });
  } catch (error) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Internal Server Error' }, { status: 500 });
  }
}
