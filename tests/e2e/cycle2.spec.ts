import { setReportOwnerCookie } from './helpers/report-owner'
import { test, expect } from '@playwright/test'

for (const width of [390, 1280]) {
  test(`Cycle 2 dashboard, accounts and print at ${width}px with simulated API responses`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    const today = '2026-12-13'
    let attempt = 0
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      const json = (body: unknown) => route.fulfill({ json: body })
      if (path === '/api/auth/session') return json({ user: { id: 1, role: 'OWNER', username: 'test', fullName: 'Test Owner' } })
      if (path === '/api/shop-day') return json({ today, label: '13 Dec' })
      if (path === '/api/dashboard') {
        attempt++
        if (attempt === 1) return route.abort()
        if (attempt === 2) return route.fulfill({ status: 500, json: {} })
        if (attempt === 3) return json({})
        if (attempt === 5) return route.fulfill({ status: 401, json: {} })
        return json({ today, lowStockItems: [], todaySales: 0, totalStockQty: 0, totalStockValue: 0, totalPotentialSales: 0,
          todayExpenses: 0, expectedCash: 0, cashVariance: 0, creditOutstanding: 0, creditorsOutstanding: 0,
          estimatedGrossProfit: 0, todayCreditSales: 0, todayRefunds: 0 })
      }
      if (path === '/api/debtors') return json([1, 2].map(id => ({ id, customerName: 'Sam', phoneNumber: '123', outstandingBalance: 10 })))
      if (path === '/api/sales') return json(['ACTIVE', 'CANCELLED'].map((status, id) => ({
        id, status, saleDate: today, paymentType: 'CASH', totalAmount: 20, items: [],
        refunds: [{ method: 'CASH', amount: 5, voidedAt: null }, { method: 'CASH', amount: 1, voidedAt: today }],
      })))
      if (path === '/api/cash' || path === '/api/closing') return json({
        openingCash: 10, cashSales: 20, totalCashSales: 20, expectedClosingCash: 26, actualCountedCash: null,
        refundOut: 5, refundRestored: 1, status: 'DRAFT',
      })
      return json([])
    })
    await page.goto('/')
    for (let i = 0; i < 3; i++) {
      await expect(page.getByText('Dashboard unavailable')).toBeVisible()
      await expect(page.getByText('All stock levels look good')).toHaveCount(0)
      await page.getByRole('button', { name: 'Retry' }).click()
      await expect.poll(() => attempt).toBe(i + 2)
    }
    await expect(page.getByTestId('dashboard-kpi-total-stock-value').first()).toBeAttached()
    await page.reload()
    await expect(page.getByText(/Your session expired/)).toBeVisible()
    await page.goto('/daily-log')
    await page.getByTestId('sale-payment-type').selectOption('CREDIT')
    await expect(page.locator('#credit-account option')).toHaveCount(4)
    await page.locator('#credit-account').selectOption('2')
    await expect(page.getByTestId('sale-customer-name')).toHaveCount(0)
    await page.locator('#credit-account').selectOption('new')
    await expect(page.getByTestId('sale-customer-name')).toBeVisible()
    await setReportOwnerCookie(page)
    await page.goto('/reports')
    for (const report of ['sales', 'cash', 'closing']) {
      await page.getByTestId('report-tab-' + report).click()
      for (const media of ['screen', 'print'] as const) {
        await page.emulateMedia({ media })
        if (report === 'sales') {
          await expect(page.getByText('CANCELLED', { exact: false }).first()).toBeVisible()
          await expect(page.getByText('net $15.00', { exact: true })).toBeVisible()
        } else {
          await expect(page.getByText('Cash refunds paid', { exact: true })).toBeVisible()
          await expect(page.getByText('Refunds voided', { exact: true })).toBeVisible()
          await expect(page.getByText('Not counted').first()).toBeVisible()
        }
      }
      await page.emulateMedia({ media: 'screen' })
    }
    expect(errors).toEqual([])
  })
}
