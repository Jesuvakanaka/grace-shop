// ZP-1557: makes the login of one person at Vyra who may help in shops, when an owner allows it. It changes nothing: it prints
// a line for the secret VYRA_STAFF, and what the person needs. Run it where only you can see it; nothing can be read again.
//   npx tsx server/new-staff.ts <short name> "<full name>"
import { randomBytes } from 'node:crypto'
import { hashSync } from 'bcryptjs'
import { appLink, newSecret } from '../src/lib/one-time-code'
import { staffList } from '../src/lib/support/staff'

const [name, fullName] = process.argv.slice(2)
if (!name || !fullName) { console.error('Use: <short name> "<full name>"'); process.exit(1) }
const password = randomBytes(12).toString('base64url'), code = newSecret(), line = JSON.stringify({ name, fullName, password: hashSync(password, 11), code })
try { staffList({ VYRA_STAFF: `[${line}]` }) } catch { console.error('The short name must be small letters, numbers and dashes, and the full name must be there.'); process.exit(1) }
console.log(`For ${fullName}, to give in person:
  name      ${name}
  password  ${password}
  code app  ${appLink('Vyra help', name, code)}

Add this line to the list in the secret VYRA_STAFF. Take it away when they leave Vyra:
  ${line}`)
