// ZP-1628: the owner of a shop must use the second step at sign-in. Until it is on, their session opens nothing except the
// pages needed to turn it on. Only on a server with several businesses; a single shop is unchanged. Server only.
import { multiBusiness } from '@/lib/business-context'

/** Copies with made-up data, where one login is shared to look around. Any other name, or none, keeps the rule. */
const MADE_UP = ['demo', 'test']
export const ownerNeedsSecondStep = (u: { role: string; codeFrom: Date | null }, env: Record<string, string | undefined> = process.env): boolean =>
  multiBusiness() && u.role === 'OWNER' && u.codeFrom === null && !MADE_UP.includes(env.GRACE_ENV ?? '')

/** What an owner without it may still call. Signing in and out ask for no session. */
export const OPEN_BEFORE_SECOND_STEP: readonly string[] = ['/api/auth/second-step', '/api/auth/change-password']
