import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { verifyPassword } from '@/lib/auth';
import { signedInResponse } from '@/lib/session-cookie';
import { defaultShopKey } from '@/lib/shop-key';
import { ensureMemberships } from '@/lib/stores';

export async function POST(request: Request) {
  let body: { username?: string; password?: string; store?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  try {
    const { username, password } = body;

    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { username },
    });

    if (!user || !user.active) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    const valid = await verifyPassword(password, user.password);
    if (!valid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Multi-store: the sign-in is for one store the person works in: the one asked for, else their first.
    const memberships = await ensureMemberships(user, defaultShopKey());
    const chosen = body.store ? memberships.find((m) => m.storeKey === body.store) : memberships[0];
    if (!chosen) {
      return NextResponse.json({ error: body.store ? 'You are not part of that store.' : 'You are not part of any store yet.' }, { status: 403 });
    }

    return await signedInResponse({ ...user, role: chosen.role }, chosen.storeKey);
  } catch (error: unknown) {
    console.error('[auth/login] failed:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
