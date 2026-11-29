// ZP-1125: say which day the shop moved to Harare days (S) and prove closed days did not change. Read only: every read
// runs in a READ ONLY transaction, so it cannot write even by mistake. Prints dates and totals only.
// Exit code 1 when a closed day before S would change (or the check cannot run), else 0.
//
//   npm run harare:check
import prisma from '../src/lib/db'
import { harareCheck } from '../src/lib/harare-check'

async function main(): Promise<number> {
  try {
    const r = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      return harareCheck(tx)
    }, { timeout: 120_000 })
    console.log('harare-check:')
    for (const l of r.lines) console.log(l)
    return r.ok ? 0 : 1
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('harare-check could not run:', error instanceof Error ? error.message : 'unknown error')
    process.exit(1)
  })
