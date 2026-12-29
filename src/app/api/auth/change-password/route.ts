import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { hashPassword, verifyPassword } from '@/lib/auth';
import { authorize } from '@/lib/api-auth';
import { currentBusiness, multiBusiness } from '@/lib/business-context';
import { signedInResponse } from '@/lib/session-cookie';
import { signInLimit, waitWords } from '@/lib/sign-in-limit';
import { validatePasswordChange } from '@/lib/password-policy';

export async function POST(request: Request) {
  const auth = await authorize(request);
  if (!auth.ok) return auth.response;
  const { session } = auth;

  let body: { currentPassword?: unknown; newPassword?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || !user.active) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const validation = validatePasswordChange({
      username: user.username,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    });
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const attempt = multiBusiness() ? signInLimit.take(currentBusiness()?.id ?? '', user.username, request.headers) : null;
    if (attempt && !attempt.ok) {
      return NextResponse.json({ error: waitWords(attempt.seconds) }, { status: 429, headers: { 'retry-after': String(attempt.seconds) } });
    }
    const currentOk = await verifyPassword(body.currentPassword as string, user.password);
    if (!currentOk) {
      return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 });
    }

    attempt?.right();
    const data = { password: await hashPassword(body.newPassword as string) };
    if (multiBusiness()) {
      // ZP-1552: other phones signed in with the old password are out; this one gets a new session.
      const changed = await prisma.user.update({ where: { id: user.id }, data: { ...data, sessionsFrom: new Date(Math.floor(Date.now() / 1000) * 1000) } });
      return await signedInResponse(changed);
    }
    await prisma.user.update({ where: { id: user.id }, data });

    return NextResponse.json({ message: 'Password changed' });
  } catch {
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
