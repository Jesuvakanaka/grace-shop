// ZP-1125 follow-up: every money screen names today as the server counts it, the same way.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '..')
const SCREENS = ['page.tsx', 'daily-log/page.tsx', 'cash/page.tsx', 'closing/page.tsx', 'sales/page.tsx', 'expenses/page.tsx']

describe('money screens', () => {
  test('each shows the server\'s "Today: …" line and none takes today from the browser clock', () => {
    for (const f of SCREENS) {
      const text = fs.readFileSync(path.join(ROOT, 'src/app/(admin)', f), 'utf8')
      assert.ok(/<ShopToday\b/.test(text) || /data-testid="shop-today"/.test(text), `${f} shows the Today line`)
      assert.ok(/useShopDa(y|te)\(|getDashboardData|\/api\/dashboard/.test(text), `${f} gets today from the server`)
      assert.doesNotMatch(text, /new Date\(\)\.toISOString\(\)/, f)
    }
  })
  test('the day field on each dated screen has a label', () => {
    for (const [f, id] of [['cash/page.tsx', 'cash-date'], ['closing/page.tsx', 'closing-date'], ['sales/page.tsx', 'sales-date'], ['expenses/page.tsx', 'expenses-date']]) {
      const text = fs.readFileSync(path.join(ROOT, 'src/app/(admin)', f), 'utf8')
      assert.match(text, new RegExp(`htmlFor="${id}"`), f)
      assert.match(text, new RegExp(`id="${id}"`), f)
    }
  })
})
