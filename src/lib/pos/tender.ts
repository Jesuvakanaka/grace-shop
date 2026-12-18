import { WebsiteError } from '@/lib/website/http'

// Existing exact-cash callers omit tender. Change never enters the ledger.
export function cashTender(due: number, received: unknown) {
  if (received === undefined) return due
  if (typeof received !== 'number' || !Number.isSafeInteger(received) || received < due ||
      received > 2147483647 || (!due && received !== 0)) {
    throw new WebsiteError(400, 'Check cash received. It must cover the cash amount due.')
  }
  return received
}
