import { NextResponse } from 'next/server';
import { liveSession } from '@/lib/live-session';
import { isHelp } from '@/lib/access';
import prisma from '@/lib/db';
import { helpUser } from '@/lib/support/service';

export async function GET(request: Request) {
  try {
    const session = await liveSession(request);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    // ZP-1557: somebody of Vyra, for as long as the owner allows it.
    if (isHelp(session.role)) return NextResponse.json({ user: await helpUser(prisma, session.help!, session.role) });

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, username: true, fullName: true, role: true },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 401 });
    }

    return NextResponse.json({ user: session.needSecondStep ? { ...user, needSecondStep: true } : user });
  } catch {
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
