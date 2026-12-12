import { NextResponse } from 'next/server';
import { getSession, ROLES, type Role, type Session } from '@/lib/auth';
import { defaultShopKey, isShopKey, openShopSlot } from '@/lib/shop-key';
import { isCatalogApi, isCatalogOnlyStore } from '@/lib/store-features';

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
 *   - token without a store                 -> 401 { error: 'Please sign in again.' }
 *   - money API for a catalogue-only store  -> 403 (src/lib/store-features.ts)
 *
 * Multi-store: on success the session's store is bound for the rest of the calling handler, so every query after
 * `await authorize(...)` reads and writes only that store's records (src/lib/shop-key.ts, src/lib/db.ts). Call it
 * directly in the route handler (or as the first statement of a helper the handler awaits).
 *
 * Usage:
 *   const auth = await authorize(request, OWNER_ONLY);
 *   if (!auth.ok) return auth.response;
 *   const { session } = auth;
 */
export async function authorize(request: Request, roles: readonly Role[] = ANY_ROLE): Promise<AuthResult> {
  // Before any await: the slot must belong to the caller's context (see openShopSlot).
  const slot = openShopSlot();
  let raw;
  try {
    raw = await getSession(request);
  } catch (error) {
    console.error('[auth] session verification unavailable:', error instanceof Error ? error.message : error);
    return { ok: false, response: NextResponse.json({ error: 'Server misconfigured' }, { status: 500 }) };
  }

  if (!raw) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  if (!isShopKey(raw.shop)) {
    return { ok: false, response: NextResponse.json({ error: 'Please sign in again.' }, { status: 401 }) };
  }
  if (slot.shop !== undefined && slot.shop !== raw.shop) {
    return { ok: false, response: NextResponse.json({ error: 'This sign-in belongs to another store.' }, { status: 403 }) };
  }
  if (!(roles as readonly string[]).includes(raw.role)) {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  if (isCatalogOnlyStore(raw.shop, defaultShopKey()) && !isCatalogApi(apiPath(request))) {
    return { ok: false, response: NextResponse.json({ error: 'This store has the catalogue, stock and marketing only.' }, { status: 403 }) };
  }
  slot.shop = raw.shop;
  return { ok: true, session: raw as Session };
}

function apiPath(request: Request): string {
  try {
    return new URL(request.url).pathname;
  } catch {
    return '';
  }
}
