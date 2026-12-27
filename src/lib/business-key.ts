// ZP-975: signing and encryption keys per business, so a session, preview link, upload permission or unsubscribe link
// made at one business is not valid at another. A single-shop server uses the secret as it is.
import { createHmac } from 'node:crypto'
import { currentBusiness } from './business-context'

export function businessKey(secret: Uint8Array): Uint8Array {
  const b = currentBusiness()
  return b ? new Uint8Array(createHmac('sha256', secret).update(`vyra:business:v1:${b.id}`).digest()) : secret
}
