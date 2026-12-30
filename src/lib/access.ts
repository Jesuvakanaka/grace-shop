// ZP-1552: what each person in a business may do. Pure; safe on the client. The owner may do everything, and STAFF ("Sells")
// keeps the rules written at each API route, as in Grace Shop. The other three exist only on a server with several
// businesses, and for them this file decides: what is not written here is refused.
export type Role = 'OWNER' | 'MANAGER' | 'STAFF' | 'CREATOR' | 'VIEWER'
export type TeamRole = Exclude<Role, 'OWNER'>
/** ZP-1557: somebody of Vyra, let in by the owner for a short time. Never a person of the business, and in no list of people. */
export type HelpRole = 'HELP_LOOK' | 'HELP_CHANGE'
export const isHelp = (r: string | undefined): r is HelpRole => r === 'HELP_LOOK' || r === 'HELP_CHANGE'

/** In the owner's words, for the screen where they choose. */
export const TEAM_ROLES: { role: TeamRole; name: string; can: string }[] = [
  { role: 'STAFF', name: 'Sells', can: 'Records sales, payments and expenses. Sees stock, prices and costs. Cannot change products or websites.' },
  { role: 'CREATOR', name: 'Adds products', can: 'Adds new products and photos. Sees prices and costs. Cannot put them on a website, use AI credits, or see sales and cash.' },
  { role: 'MANAGER', name: 'Manages the shop', can: 'Does everything in the shop, including websites and AI credits. Cannot change the team or your plan, send marketing, or download your data.' },
  { role: 'VIEWER', name: 'Only looks', can: 'Sees products, costs, stock, sales, cash and who owes you. Cannot change anything.' },
]
export const isTeamRole = (r: unknown): r is TeamRole => TEAM_ROLES.some((t) => t.role === r)
export const roleName = (r: string): string => (r === 'OWNER' ? 'Owner' : isHelp(r) ? 'Vyra help' : (TEAM_ROLES.find((t) => t.role === r)?.name ?? r))
/** Runs the shop day by day: the owner's screens for products, websites and money. */
export const runsShop = (r: string | undefined): boolean => r === 'OWNER' || r === 'MANAGER'

export const addsProducts = (r: string | undefined): boolean => runsShop(r) || r === 'CREATOR'

const under = (path: string, places: readonly string[]) => places.some((p) => path === p || path.startsWith(`${p}/`))

const EVERYONE = ['POST /api/auth/change-password', 'GET /api/auth/second-step', 'POST /api/auth/second-step']
const LOOKS = ['/api/products', '/api/stock-movements', '/api/dashboard', '/api/shop-day', '/api/sales', '/api/expenses', '/api/cash', '/api/closing', '/api/debtors', '/api/creditors'] // what the first screen and Reports read
const RULES: Record<'MANAGER' | 'CREATOR' | 'VIEWER', (method: string, path: string) => boolean> = {
  MANAGER: (method, path) =>
    under(path, ['/api/products', '/api/images', '/api/videos', '/api/upload', '/api/stock-movements', '/api/sales', '/api/sale-refunds', '/api/cash', '/api/closing', '/api/creditors', '/api/debtors', '/api/expenses', '/api/exchange-rate', '/api/shop-day', '/api/dashboard', '/api/insights', '/api/capture', '/api/studio/archive', '/api/website']) ||
    (method === 'GET' && path === '/api/studio/credits'), // sees the credits; the limit is the owner's
  CREATOR: (method, path) =>
    (method === 'GET' && (under(path, ['/api/images', '/api/videos']) || path === '/api/products')) ||
    (method === 'POST' && path === '/api/upload') ||
    ((method === 'GET' || method === 'POST') && path === '/api/website/add-product') ||
    ((method === 'GET' || method === 'PUT') && /^\/api\/website\/edit-product\/\d+$/.test(path)),
  VIEWER: (method, path) => method === 'GET' && (LOOKS.includes(path) || under(path, ['/api/images', '/api/videos'])),
}
// What Vyra's help sees and changes. Nothing with a customer in it: no sales, debts, reviews, messages, visits, cash or stock
// notes. Not the team, the plan, credits, downloads, opening a website, or deleting. What is not written here is refused.
const HELP_SEES = ['/api/images', '/api/videos', '/api/website/sites', '/api/website/categories', '/api/website/settings', '/api/website/edit-product']
const HELP_CHANGES = [/^PUT \/api\/website\/edit-product\/\d+$/, /^PATCH \/api\/website\/sites\/[^/]+$/, /^PATCH \/api\/website\/sites\/[^/]+\/own$/, /^PUT \/api\/website\/sites\/[^/]+\/products\/\d+$/, /^POST \/api\/upload$/]
const helpMayCall = (role: HelpRole, method: string, path: string): boolean =>
  (method === 'GET' && (path === '/api/products' || path === '/api/website/products' || under(path, HELP_SEES))) || (role === 'HELP_CHANGE' && HELP_CHANGES.some((c) => c.test(`${method} ${path}`)))

export function mayCall(role: string, method: string, path: string): boolean {
  if (isHelp(role)) return helpMayCall(role, method, path)
  if (!Object.hasOwn(RULES, role)) return false
  return EVERYONE.includes(`${method} ${path}`) || RULES[role as keyof typeof RULES](method, path)
}

const HELP_PAGES = { exact: ['/products', '/website', '/website/categories', '/website/settings'], under: ['/website/products', '/website/sites'] }
const PAGES: Record<'CREATOR' | 'VIEWER' | HelpRole, { exact: string[]; under: string[] }> = {
  CREATOR: { exact: ['/products', '/website/add', '/settings/password'], under: ['/website/products'] },
  VIEWER: { exact: ['/', '/products', '/stock-ledger', '/reports', '/settings/password'], under: [] },
  HELP_LOOK: HELP_PAGES,
  HELP_CHANGE: HELP_PAGES,
}
const OWNER_PAGES = ['/marketing', '/import', '/settings/your-data', '/settings/your-plan', '/settings/team', '/settings/help']
/** Whether a back office page is for this person. A page the API refuses would only show errors. */
export function mayOpen(role: string, href: string): boolean {
  const path = href.split('?')[0]
  if (role === 'OWNER' || role === 'STAFF') return true
  if (role === 'MANAGER') return !under(path, OWNER_PAGES)
  if (!Object.hasOwn(PAGES, role)) return false
  const p = PAGES[role as keyof typeof PAGES]
  return p.exact.includes(path) || under(path, p.under)
}
/** Whether the round + button has anything for this person. */
export const hasActions = (role: string): boolean => role !== 'VIEWER' && !isHelp(role)
/** Where this person starts. */
export const homeOf = (role: string): string => (mayOpen(role, '/') ? '/' : '/products')
