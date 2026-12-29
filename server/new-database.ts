// ZP-975: gives every business in VYRA_DIRECTORY its own database and its own login, if it has none yet. The name, login and
// password are the ones in its VYRA_DB_<ID>. VYRA_DB_ADMIN is a login that may create databases; the server never gets it.
import { PrismaClient } from '@prisma/client'
import { readDirectory } from './directory'

const NAME = /^[a-z][a-z0-9_]{2,40}$/
async function main() {
  const admin = process.env.VYRA_DB_ADMIN
  if (!admin) throw new Error('VYRA_DB_ADMIN is missing.')
  const db = new PrismaClient({ datasources: { db: { url: admin } }, log: [] })
  try {
    for (const b of readDirectory(process.env)) {
      const u = new URL(b.databaseUrl), name = u.pathname.slice(1), login = u.username, password = decodeURIComponent(u.password)
      if (!NAME.test(name) || !NAME.test(login) || !/^[A-Za-z0-9]{24,}$/.test(password)) throw new Error(`${b.id}: the database or login name, or the password, is not of the expected kind.`)
      const [role] = await db.$queryRaw<unknown[]>`SELECT 1 FROM pg_roles WHERE rolname = ${login}`
      if (!role) await db.$executeRawUnsafe(`CREATE ROLE ${login} LOGIN PASSWORD '${password}'`)
      const [there] = await db.$queryRaw<{ owner: string }[]>`SELECT pg_get_userbyid(datdba)::text AS owner FROM pg_database WHERE datname = ${name}`
      if (there && there.owner !== login) throw new Error(`${b.id}: the database exists and belongs to another login.`)
      if (!there) {
        await db.$executeRawUnsafe(`GRANT ${login} TO CURRENT_USER`)
        await db.$executeRawUnsafe(`CREATE DATABASE ${name} OWNER ${login}`)
        await db.$executeRawUnsafe(`REVOKE ${login} FROM CURRENT_USER`)
      }
      // Its own login owns it; every other login is kept out. Done by the owner, and harmless to repeat.
      const own = new PrismaClient({ datasources: { db: { url: b.databaseUrl } }, log: [] })
      try { await own.$executeRawUnsafe(`REVOKE ALL ON DATABASE ${name} FROM PUBLIC`) } finally { await own.$disconnect() }
      console.log(`${b.id}: ${there ? 'has its database' : 'database made'}`)
    }
  } finally { await db.$disconnect() }
}
main().catch((e: unknown) => {
  // A failed statement can carry the password in its text: say only what kind of failure it was.
  const known = e instanceof Error && !e.name.startsWith('PrismaClient')
  console.error(known ? (e as Error).message : `The database refused (${(e as { code?: string }).code ?? 'no code'}).`)
  process.exit(1)
})
