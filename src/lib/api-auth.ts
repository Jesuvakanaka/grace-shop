import { NextResponse } from 'next/server';
import { isHelp, mayCall } from '@/lib/access';
import prisma from '@/lib/db';
import { writeChange } from '@/lib/support/service';
import { ROLES, type Role, type Session } from '@/lib/auth';
import { liveSession } from '@/lib/live-session';
import { OPEN_BEFORE_SECOND_STEP } from '@/lib/second-step-rule';

export const OWNER_ONLY: readonly Role[] = ['OWNER'];
export const ANY_ROLE: readonly Role[] = ROLES;

export type AuthResult =
  | { ok: true; session: Session }
  | { ok: false; response: NextResponse };

/**
 * Shared auth check for API route handlers.
 *   - no / invalid / expired token          -> 401 { error: 'Unauthorized' }
 *   - valid token, role not in `roles`      -> 403 { error: 'Forbidden' }
 *   - JWT secret misconfigured (fail closed) -> 500 { error: 'Server misconfigured' }
 *
 * Usage:
 *   const auth = await authorize(request, OWNER_ONLY);
 *   if (!auth.ok) return auth.response;
 *   const { session } = auth;
 */
export async function authorize(request: Request, roles: readonly Role[] = ANY_ROLE): Promise<AuthResult> {
  let raw;
  try {
    raw = await liveSession(request);
  } catch (error) {
    console.error('[auth] session verification unavailable:', error instanceof Error ? error.message : error);
    return { ok: false, response: NextResponse.json({ error: 'Server misconfigured' }, { status: 500 }) };
  }

  if (!raw) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  // ZP-1628: an owner turns on the second step before anything else opens.
  if (raw.needSecondStep && !OPEN_BEFORE_SECOND_STEP.includes(new URL(request.url).pathname)) {
    return { ok: false, response: NextResponse.json({ error: 'Turn on the second step at sign-in first.', needSecondStep: true }, { status: 403 }) };
  }
  // ZP-1552: OWNER and STAFF by the route's own rule; the other roles by the one list in access.ts.
  const allowed = (ROLES as readonly string[]).includes(raw.role) ? (roles as readonly string[]).includes(raw.role) : mayCall(raw.role, request.method, new URL(request.url).pathname);
  if (!allowed) {
    return { ok: false, response: NextResponse.json({ error: isHelp(raw.role) ? (request.method === 'GET' ? 'Vyra\u2019s help cannot see this.' : 'Vyra\u2019s help may not change this.') : 'Forbidden' }, { status: 403 }) };
  }
  // ZP-1557: written down before it is done. If that fails, it is not done.
  if (isHelp(raw.role) && request.method !== 'GET') {
    try {
      await writeChange(prisma, raw.help!, request.method, new URL(request.url).pathname);
    } catch (error) {
      console.error('[auth] support change not recorded:', error instanceof Error ? error.name : 'error');
      return { ok: false, response: NextResponse.json({ error: 'Not saved: it could not be written down.' }, { status: 500 }) };
    }
  }
  return { ok: true, session: raw as Session };
}
