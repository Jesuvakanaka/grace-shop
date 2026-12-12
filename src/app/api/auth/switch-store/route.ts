import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import prisma from '@/lib/db';
import { signedInResponse } from '@/lib/session-cookie';
import { isShopKey } from '@/lib/shop-key';
import { membership } from '@/lib/stores';

/**
 * Multi-store: move the sign-in to another store the person works in. A new session cookie is issued for that store
 * with their role there; nothing else changes. Not a member of it: 403.
 */
export async function POST(request: Request) {
  let body: { store?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  try {
    const session = await getSession(request);
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!isShopKey(body.store)) return NextResponse.json({ error: 'Choose a store.' }, { status: 400 });

    const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { id: true, username: true, fullName: true, active: true } });
    if (!user || !user.active) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const m = await membership(user.id, body.store);
    if (!m) return NextResponse.json({ error: 'You are not part of that store.' }, { status: 403 });

    return await signedInResponse({ ...user, role: m.role }, m.storeKey);
  } catch (error: unknown) {
    console.error('[auth/switch-store] failed:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
