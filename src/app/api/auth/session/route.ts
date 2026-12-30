import { NextResponse } from 'next/server';
import { liveSession } from '@/lib/live-session';
import prisma from '@/lib/db';

export async function GET(request: Request) {
  try {
    const session = await liveSession(request);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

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
