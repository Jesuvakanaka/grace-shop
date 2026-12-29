import { NextResponse } from 'next/server';
import prisma from '@/lib/db';
import { verifyPassword } from '@/lib/auth';
import { currentBusiness, multiBusiness } from '@/lib/business-context';
import { signedInResponse } from '@/lib/session-cookie';
import { signInLimit, waitWords } from '@/lib/sign-in-limit';

/** A hash of nothing anybody knows: a name that does not exist takes as long to refuse as a wrong password. */
const NOBODY = '$2a$10$ag2JO1PiK3pOdLzjh6kc/e62DJpKprXRQzrAz/taOIv9pPx56yGXi';

export async function POST(request: Request) {
  let body: { username?: string; password?: string };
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

    // ZP-1647: with several businesses, wrong tries are slowed down.
    const wrong = multiBusiness() ? 'The name or the password is not right.' : 'Invalid credentials';
    const attempt = multiBusiness() ? signInLimit.take(currentBusiness()?.id ?? '', String(username), request.headers) : null;
    if (attempt && !attempt.ok) {
      return NextResponse.json({ error: waitWords(attempt.seconds) }, { status: 429, headers: { 'retry-after': String(attempt.seconds) } });
    }

    let user = await prisma.user.findUnique({
      where: { username },
    });
    // ZP-1552: names chosen from an invitation are in small letters, and a phone likes to begin with a capital.
    if (!user && multiBusiness() && typeof username === 'string') user = await prisma.user.findUnique({ where: { username: username.trim().toLowerCase() } });

    if (!user || !user.active) {
      if (attempt) await verifyPassword(String(password), NOBODY);
      return NextResponse.json({ error: wrong }, { status: 401 });
    }

    const valid = await verifyPassword(password, user.password);
    if (!valid) {
      return NextResponse.json({ error: wrong }, { status: 401 });
    }

    attempt?.right();
    return await signedInResponse(user);
  } catch (error: unknown) {
    console.error('[auth/login] failed:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
