// ZP-975: brings every business's database up to date, one after the other, and stops at the first that fails.
// The database in each VYRA_DB_<ID> is migrated with VYRA_DB_OWNER_<ID> when set: a login that may change tables.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { databaseVariable, readDirectory } from './directory'

const env = process.env
try {
  const list = readDirectory(env)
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
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
