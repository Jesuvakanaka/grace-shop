// ZP-1552: somebody who only adds products (role CREATOR) prepares them; the owner or a manager puts them on a website. A
// product that customers can see is not theirs to change, because a change would show at once.
import { WebsiteError } from '@/lib/website/error'

export function needNoWebsite(role: string, websiteIds: string[]): void {
  if (role === 'CREATOR' && websiteIds.length) throw new WebsiteError(403, 'Customers can see this product, so only the owner or a manager can change it.')
}
/** Without websites to choose from, the form asks nothing about them. */
export const forCreator = <T extends { websites: unknown[] }>(role: string, choices: T): T => (role === 'CREATOR' ? { ...choices, websites: [] } : choices)
