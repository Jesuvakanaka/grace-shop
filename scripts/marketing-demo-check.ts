// ZP-1120 (MM-15-AC2): report anything in the marketing records that looks like demo or test data. Read only: it
// changes nothing, deletes nothing and blocks nothing; it prints counts and record numbers, never names or text.
// Run it on the live shop after a release, and before trusting Results. Exit code is always 0 unless it cannot run.
//
//   npm run marketing:demo-check
import prisma from '../src/lib/db'
import { demoDataReport } from '../src/lib/marketing/demo-check'

async function main(): Promise<number> {
  try {
    const r = await demoDataReport(prisma)
    console.log(`marketing-demo-check: server is ${r.server}.`)
    if (r.clean) console.log('Nothing in the marketing records looks like demo or test data.')
    for (const f of r.findings) console.log(`${f.count} ${f.what}: record numbers ${f.ids.join(', ')}${f.count > f.ids.length ? ', …' : ''}`)
    return 0
  } finally {
    await prisma.$disconnect()
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('marketing-demo-check could not run:', error instanceof Error ? error.message : 'unknown error')
    process.exit(1)
  })
