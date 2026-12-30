// ZP-1557: what the owner reads about Vyra's help. Pure; safe on the client.
export const HOURS = [1, 24, 72] as const
export const HOUR_WORDS: Record<(typeof HOURS)[number], string> = { 1: '1 hour', 24: '1 day', 72: '3 days' }

export interface HelpVisit { id: number; fullName: string; reason: string; at: string; changes: { id: number; path: string; at: string }[] }
export interface HelpAccess { id: number; open: boolean; mayChange: boolean; reason: string; openedBy: string; from: string; until: string; visits: HelpVisit[] }
export interface HelpState { list: HelpAccess[] }

/** "Changed" is written down before it is saved, so a save that then failed is in the list too. */
export function changeWords(path: string): string {
  if (path === '/api/upload') return 'Added a photo'
  if (/\/products\/\d+$/.test(path)) return 'Changed a product on a website'
  if (path.startsWith('/api/website/edit-product/')) return 'Changed a product'
  if (path.endsWith('/own')) return 'Changed a website\u2019s own details'
  if (path.startsWith('/api/website/sites/')) return 'Changed a website\u2019s settings'
  return 'Changed something'
}
