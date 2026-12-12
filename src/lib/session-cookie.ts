import { NextResponse } from 'next/server';
import { createToken } from '@/lib/auth';

export const AUTH_COOKIE_NAME = 'auth-token';
export const AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24; // 24 hours, same as the JWT expiry

interface SignedInUser {
  id: number;
  username: string;
  fullName: string;
  role: string;
}

/**
 * The sign-in response for POST /api/auth/login (and the store switch):
 * body `{ user: { id, username, fullName, role, store } }` plus the HttpOnly session cookie.
 * Multi-store: a sign-in is for one store; `role` is the person's role in that store.
 * Throws if the JWT secret is misconfigured; callers turn that into a generic 500.
 */
export async function signedInResponse(user: SignedInUser, store?: string): Promise<NextResponse> {
  const token = await createToken(user.id, user.username, user.role, store);

  const response = NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      ...(store ? { store } : {}),
    },
  });

  response.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  });

  return response;
}
