// ZP-1120 (MM-15-AC2): which server this is. Only the live shop may contact real accounts. Pure.
// GRACE_ENV names the server: production (the live shop), uat, demo, test or development. It fails closed: a server
// that does not say "production", exactly, is treated as a test copy, so a missing or misspelt name never goes live.

type Env = Record<string, string | undefined>

export const ENVIRONMENTS = ['production', 'uat', 'demo', 'test', 'development'] as const
export type EnvironmentName = (typeof ENVIRONMENTS)[number]

const WORDS: Record<Exclude<EnvironmentName, 'production'>, string> = {
  uat: 'the test copy (UAT)', demo: 'a demo copy', test: 'an automated test run', development: 'a developer\'s computer',
}

export interface ServerEnvironment {
  /** True only when GRACE_ENV is exactly "production". */
  production: boolean
  /** The recognised name, or null when it is missing or not recognised. */
  name: EnvironmentName | null
  /** One plain line for the owner; null on the live shop. */
  note: string | null
}

export function serverEnvironment(env: Env = process.env): ServerEnvironment {
  const raw = env.GRACE_ENV
  if (raw === 'production') return { production: true, name: 'production', note: null }
  if (raw === undefined || raw.trim() === '') {
    return { production: false, name: null, note: 'This server does not say it is the live shop (GRACE_ENV is not set), so nothing goes out to real accounts.' }
  }
  const name = (ENVIRONMENTS as readonly string[]).includes(raw) ? (raw as Exclude<EnvironmentName, 'production'>) : null
  if (!name) {
    return { production: false, name: null, note: `This server's name "${raw.slice(0, 40)}" is not one the app knows, so it is treated as a test copy and nothing goes out to real accounts.` }
  }
  return { production: false, name, note: `This server is ${WORDS[name]}, not the live shop, so nothing goes out to real accounts.` }
}

/** True only on the live shop. */
export function isProductionServer(env: Env = process.env): boolean {
  return serverEnvironment(env).production
}
