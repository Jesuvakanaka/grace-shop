// ZP-979: the central directory of a server that runs several businesses: which address is whose, and where each
// business's own data is. It holds addresses and names of places only. Database logins come from VYRA_DB_<ID>, one per
// business, which the host fills from its secret store. Every mistake stops the server at start; nothing is guessed.
//   VYRA_DIRECTORY = [{"id":"msasa","name":"Msasa Trading","office":"office.msasa.example","websites":{"style":"msasa.example","tech":"tech.msasa.example"},"photos":"vyra-msasa-photos"}]

export interface DirectoryEntry {
  id: string
  /** Shown in the back office until the business has a logo of its own. */
  name: string
  office: string
  /** Website id (the row in the business's own database) to address. Empty for a business that has no website yet. */
  websites: Record<string, string>
  /** The business's own bucket, or its own folder when photos are kept on disk. */
  photos: string
  databaseUrl: string
}
/** The copies of the server Google may run at once: --max-instances in deploy-vyra.yml. */
export const SERVERS = 2
/** While a release swaps servers, the old copies and the new ones run together, each with its own connections. */
export const RELEASES_AT_ONCE = 2
/**
 * Connections for each business on each server. Three were no faster. Never one: a save that also reads outside its
 * transaction would wait for itself. This is the only number there is: a login that carries another one is refused, so the
 * check below counts what is really used. docs/architecture/vyra-start-hosting-and-data.md.
 */
export const CONNECTIONS_EACH = 2
/** For the release job, backups, a person looking, and the ones Postgres and Google keep for themselves. */
export const SPARE = 10

export const connectionsNeeded = (businesses: number): number => businesses * CONNECTIONS_EACH * SERVERS * RELEASES_AT_ONCE + SPARE
/** Why this many businesses may not run on a database server that allows `most` connections, or null when they may. */
export function tooManyBusinesses(most: number, businesses: number): string | null {
  const needed = connectionsNeeded(businesses)
  return needed <= most ? null : `The database server allows ${most} connections, and ${businesses} businesses can need ${needed} during a release. Past that, every shop fails at random. Raise the limit first (deploy/vyra/setup.sh). Nothing was changed.`
}
/** The database server an address leads to. Businesses on the same one share its connections. */
export function databaseServer(url: string): string {
  const u = new URL(url)
  return u.searchParams.get('host') ?? `${u.hostname}:${u.port || 5432}`
}
export const databaseVariable = (id: string): string => `VYRA_DB_${id.toUpperCase().replaceAll('-', '_')}`

const ID = /^[a-z][a-z0-9-]{1,30}$/
const HOST = /^(?=.{4,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

export function readDirectory(env: Record<string, string | undefined>): DirectoryEntry[] {
  let raw: unknown
  try { raw = JSON.parse(env.VYRA_DIRECTORY ?? '') } catch { throw new Error('VYRA_DIRECTORY is missing or is not JSON.') }
  if (!Array.isArray(raw) || !raw.length) throw new Error('VYRA_DIRECTORY lists no business.')
  const used = new Map<string, string>()
  const once = (kind: string, value: string, id: string) => {
    const key = `${kind} ${value}`
    if (used.has(key)) throw new Error(`${id}: its ${kind}${kind === 'address' ? ` ${value}` : ''} is already used by ${used.get(key)}.`)
    used.set(key, id)
  }
  return raw.map((e, i) => {
    const { id, name, office, websites, photos } = (e ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Business ${i + 1}: id must be small letters, numbers and dashes.`)
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${id}: name is missing.`)
    if (typeof photos !== 'string' || !photos.trim()) throw new Error(`${id}: photos is missing.`)
    if (!websites || typeof websites !== 'object' || Array.isArray(websites)) throw new Error(`${id}: websites is missing.`)
    const variable = databaseVariable(id)
    let database: URL
    try { database = new URL(env[variable] ?? '') } catch { throw new Error(`${id}: ${variable} is missing or is not an address.`) } // never print the value
    if (!/^postgres(ql)?:$/.test(database.protocol) || database.pathname.length < 2) throw new Error(`${id}: ${variable} must be a Postgres address with a database name.`)
    const limits = database.searchParams.getAll('connection_limit')
    if (limits.length > 1 || (limits.length && limits[0] !== String(CONNECTIONS_EACH))) throw new Error(`${id}: ${variable} may not set its own connection_limit. Every business has ${CONNECTIONS_EACH} on each server; the release check counts on that.`)
    database.searchParams.set('connection_limit', String(CONNECTIONS_EACH))
    once('database variable', variable, id)
    once('database', `${database.searchParams.get('host') ?? database.host}${database.pathname}`, id)
    once('photo storage', photos.trim(), id)
    for (const host of [office, ...Object.values(websites)]) {
      if (typeof host !== 'string' || !HOST.test(host)) throw new Error(`${id}: ${JSON.stringify(host)} is not a web address. Write it as shop.example, in small letters.`)
      once('address', host, id)
    }
    return { id, name: name.trim(), office: office as string, websites: websites as Record<string, string>, photos: photos.trim(), databaseUrl: database.toString() }
  })
}
