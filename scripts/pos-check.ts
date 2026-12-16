import { PrismaClient } from '@prisma/client'
import { isShopDay } from '../src/lib/shop-day'
import { checkCutover } from '../src/lib/pos-cutover'

async function main() {
  const [through, ...extra] = process.argv.slice(2)
  if (!isShopDay(through) || extra.length) {
    console.error('Usage: npm run pos:check -- YYYY-MM-DD (last closed legacy shop day)')
    return 2
  }
  const db = new PrismaClient()
  try {
    const report = await checkCutover(db, through)
    console.log(JSON.stringify(report, null, 2))
    return report.decision === 'HOLD' ? 1 : 0
  } finally {
    await db.$disconnect()
  }
}

main().then(code => { process.exitCode = code }).catch(() => {
  console.error('Cutover check failed. Check database access, schema and numeric values. No opening entries authorised.')
  process.exitCode = 2
})
