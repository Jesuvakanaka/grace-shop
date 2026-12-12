import { describe, test } from 'node:test'
import assert from 'node:assert'
import { isCatalogApi, isCatalogOnlyStore, isCatalogPage } from '../src/lib/store-features'

describe('catalogue-only stores', () => {
  test('only stores other than the main one are catalogue-only', () => {
    assert.strictEqual(isCatalogOnlyStore('vyra', 'vyra'), false)
    assert.strictEqual(isCatalogOnlyStore('grace-boutique', 'vyra'), true)
  })

  test('catalogue pages: products, photos, stock, website, marketing', () => {
    for (const p of ['/products', '/products/12', '/capture', '/stock-ledger', '/website', '/marketing/posts', '/insights', '/stores', '/settings/password']) {
      assert.ok(isCatalogPage(p), p)
    }
    for (const p of ['/', '/sales', '/cash', '/closing', '/expenses', '/debtors', '/creditors', '/daily-log', '/import', '/reports', '/settings/exchange-rate', '/productsx']) {
      assert.ok(!isCatalogPage(p), p)
    }
  })

  test('catalogue APIs leave out sales, refunds, cash and closing', () => {
    for (const p of ['/api/products', '/api/products/3', '/api/upload', '/api/marketing/posts', '/api/website/settings', '/api/stock-movements/adjust', '/api/auth/session']) {
      assert.ok(isCatalogApi(p), p)
    }
    for (const p of ['/api/sales', '/api/sale-refunds/1', '/api/cash', '/api/closing', '/api/expenses', '/api/debtors', '/api/creditors', '/api/import', '/api/dashboard', '/api/shop-day']) {
      assert.ok(!isCatalogApi(p), p)
    }
  })
})
