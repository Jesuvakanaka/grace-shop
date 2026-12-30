// ZP-975: brings every business's database up to date, one after the other, and stops at the first that fails.
// The database in each VYRA_DB_<ID> is migrated with VYRA_DB_OWNER_<ID> when set: a login that may change tables.
// First it checks that the database server allows as many connections as the shops may use together.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { databaseServer, databaseVariable, readDirectory, tooManyBusinesses } from './directory'

const env = process.env
async function enoughConnections(url: string, businesses: number) {
  const db = new PrismaClient({ datasources: { db: { url } } })
  try {
    const [{ most }] = await db.$queryRaw<{ most: number }[]>`select current_setting('max_connections')::int as most`
    const problem = tooManyBusinesses(most, businesses)
    if (problem) throw new Error(problem)
  } finally { await db.$disconnect() }
}

async function main() {
  const list = readDirectory(env)
  const servers = Map.groupBy(list, (b) => databaseServer(b.databaseUrl))
  for (const on of servers.values()) await enoughConnections(on[0].databaseUrl, on.length)
  for (const [i, b] of list.entries()) {
    const url = env[databaseVariable(b.id).replace('VYRA_DB_', 'VYRA_DB_OWNER_')] ?? b.databaseUrl
    try {
      execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: path.resolve(__dirname, '..'), env: { ...env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'inherit' })
      console.log(`${b.id}: up to date (${i + 1} of ${list.length})`)
    } catch {
      console.error(`${b.id}: FAILED. Not started: ${list.slice(i + 1).map((x) => x.id).join(', ') || 'none'}.`)
      process.exit(1)
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
