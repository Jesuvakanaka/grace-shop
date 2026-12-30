// ZP-1552: what each kind of helper may do, checked against every API route there is. A new route is refused until access.ts
// names it, and this list shows it.
import assert from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { homeOf, mayCall, mayOpen, TEAM_ROLES } from '../src/lib/access'

const calls = (readdirSync('src/app/api', { recursive: true }) as string[]).filter((f) => f.endsWith('route.ts')).map((f) => `src/app/api/${f}`).flatMap((f) => {
  const path = `/${f.replace(/^src\/app\//, '').replace(/\/route\.ts$/, '').replace(/\[[^\]]+\]/g, '7')}`
  return [...readFileSync(f, 'utf8').matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => `${m[1]} ${path}`)
}).filter((c) => !/ \/api\/(public|auth|images\/public|videos\/public|internal|cron|webhooks?|health)\b/.test(c)).sort()
const allowed = (role: string) => calls.filter((c) => { const [m, p] = c.split(' '); return mayCall(role, m, p) })

test('somebody who adds products: that and nothing else', () => {
  assert.deepStrictEqual(allowed('CREATOR'), ['GET /api/images/7', 'GET /api/products', 'GET /api/videos/7', 'GET /api/website/add-product', 'GET /api/website/edit-product/7', 'POST /api/upload', 'POST /api/website/add-product', 'PUT /api/website/edit-product/7'])
})
test('somebody who only looks changes nothing', () => {
  assert.ok(allowed('VIEWER').length > 5); assert.deepStrictEqual(allowed('VIEWER').filter((c) => !c.startsWith('GET ')), [])
  for (const c of ['GET /api/website/sites', 'GET /api/business/export', 'GET /api/marketing/contacts/export', 'GET /api/studio/credits']) assert.ok(!allowed('VIEWER').includes(c), c)
})
test('a manager does not reach the team, the plan, the download, marketing, import or the credit limit', () => {
  const refused = calls.filter((c) => !allowed('MANAGER').includes(c))
  assert.deepStrictEqual([...new Set(refused.map((c) => c.split(' ')[1].split('/').slice(0, 4).join('/').replace(/\/7$/, '')).filter((p) => !/^\/api\/(marketing|import|business)\b/.test(p)))], ['/api/studio/credits'], refused.join('\n'))
  assert.ok(allowed('MANAGER').includes('GET /api/studio/credits'))
})
test('Vyra\u2019s help sees products and websites and nothing with a customer in it; changing is a short list of its own', () => {
  const sees = ['GET /api/images/7', 'GET /api/products', 'GET /api/videos/7', 'GET /api/website/categories', 'GET /api/website/edit-product/7', 'GET /api/website/products', 'GET /api/website/settings', 'GET /api/website/sites', 'GET /api/website/sites/7', 'GET /api/website/sites/7/open', 'GET /api/website/sites/7/own']
  assert.deepStrictEqual(allowed('HELP_LOOK'), sees)
  assert.deepStrictEqual(allowed('HELP_CHANGE').filter((c) => !sees.includes(c)), ['PATCH /api/website/sites/7', 'PATCH /api/website/sites/7/own', 'POST /api/upload', 'PUT /api/website/edit-product/7', 'PUT /api/website/sites/7/products/7'])
  for (const role of ['HELP_LOOK', 'HELP_CHANGE']) { assert.ok(!mayCall(role, 'POST', '/api/auth/change-password')); for (const page of ['/', '/sales', '/debtors', '/stock-ledger', '/website/reviews', '/website/add', '/settings/help', '/settings/team', '/marketing']) assert.strictEqual(mayOpen(role, page), false, page); assert.ok(mayOpen(role, homeOf(role))) }
})
test('an unknown kind of person may do nothing', () => {
  for (const role of ['', 'ADMIN', 'HELP', 'help_look', 'owner', 'toString', '__proto__', 'constructor']) { assert.deepStrictEqual(allowed(role), [], role); assert.strictEqual(mayOpen(role, '/products'), false, role) }
})
test('everybody has a first page they may open, and can change their own password', () => {
  for (const { role } of TEAM_ROLES) { assert.ok(mayOpen(role, homeOf(role))); assert.ok(mayOpen(role, '/settings/password')); if (role !== 'STAFF') assert.ok(mayCall(role, 'POST', '/api/auth/change-password')) }
  assert.strictEqual(mayOpen('CREATOR', '/productsx'), false); assert.strictEqual(mayOpen('MANAGER', '/settings/team'), false); assert.strictEqual(mayOpen('VIEWER', '/website/add'), false)
})
