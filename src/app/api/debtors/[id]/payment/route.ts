import { posSalesEnabled } from '@/lib/pos/access'
import { WebsiteError } from '@/lib/website/http';
import { NextResponse } from 'next/server';
import { recordDebtorPayment } from '@/lib/debtors';
import { authorize } from '@/lib/api-auth';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;
  try {
    const { id } = await params;
    const body = await request.json();
    const { amount, notes } = body;
    
    if (typeof amount !== 'number' || amount <= 0) {
      return NextResponse.json({ error: 'amount must be > 0' }, { status: 400 });
    }

    const pilot = posSalesEnabled()
    if (body.cashRequestKey != null && (body.channel != null || body.requestKey != null || body.reference != null)) {
      throw new WebsiteError(400, 'Choose one payment method.')
    }
    if (!pilot && (body.channel != null || body.requestKey != null || body.reference != null)) {
      throw new WebsiteError(409, 'Register collections are disabled. Refresh the page.')
    }
    if (notes != null && typeof notes !== 'string') throw new WebsiteError(400, 'Invalid notes.')
    const payment = await recordDebtorPayment(Number(id), amount, notes, session.username, new Date(), pilot ? {
      actor: session, requestKey: body.cashRequestKey ?? body.requestKey,
      channel: body.cashRequestKey != null ? 'CASH' : body.channel, reference: body.reference,
    } : undefined);
    return NextResponse.json(payment, { status: 201 });
  } catch (error) {
    if (error instanceof WebsiteError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'Unable to confirm payment. Retry with the same details.' }, { status: 500 });
  }
}
