import { NextResponse } from 'next/server';
import { getDashboardData } from '@/lib/dashboard';
import { authorize, OWNER_ONLY } from '@/lib/api-auth';

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY);
  if (!auth.ok) return auth.response;
  try {
    const data = await getDashboardData();
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Unable to load dashboard' }, { status: 500 });
  }
}
