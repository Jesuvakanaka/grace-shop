import db from '../src/lib/db'
import { purgeExpiredEvidence } from '../src/lib/pos/evidence'

purgeExpiredEvidence()
  .then(({ count }) => console.log('Expired merchant copies cleared', count))
  .catch(() => { console.error('Merchant copy cleanup failed'); process.exitCode = 1 })
  .finally(() => db.$disconnect())
