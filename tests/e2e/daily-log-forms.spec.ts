import { setReportOwnerCookie } from './helpers/report-owner'
// ZP-1155: the four Daily Log forms after the split, and report switching, with simulated API responses (no
// database). Checks what each form sends, that a refused entry keeps what was typed, and that the selectors the
// other e2e tests use still work.
import { test, expect, type Page } from '@playwright/test'

const TODAY = '2026-12-15'

async function mockApi(page: Page, posts: { url: string; body: Record<string, unknown> }[], refuse: (path: string) => string | null = () => null) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    if (path === '/api/auth/session') return json({ user: { id: 1, role: 'OWNER', username: 'test', fullName: 'Test Owner' } })
    if (path === '/api/shop-day') return json({ today: TODAY, label: 'Tuesday 15 December 2026' })
    if (route.request().method() === 'POST') {
      posts.push({ url: path, body: route.request().postDataJSON() })
      const reason = refuse(path)
      return reason ? json({ error: reason }, 400) : json({ id: 1 }, 201)
    }
    if (path === '/api/products') return json([{ id: 3, itemNumber: 'A3', productName: 'Dress', currentQuantity: 5, sellingPriceUsd: 12.5 }])
    if (path === '/api/debtors') return json([{ id: 4, customerName: 'Sam', phoneNumber: '0772', outstandingBalance: 20, status: 'OPEN' }])
    if (path === '/api/creditors') return json([{ id: 6, creditorName: 'Supplier Co', outstandingBalance: 50, status: 'OPEN' }])
    if (path === '/api/cash') return json({ openingCash: 20, cashSales: 200, expectedClosingCash: 220, actualCountedCash: null, variance: null })
    if (path === '/api/closing') return json({ status: 'DRAFT', openingCash: 20, totalCashSales: 200, expectedClosingCash: 220, stockNotes: 'All counted' })
    if (path === '/api/sales') return json([])
    if (path === '/api/expenses') return json([{ id: 1, category: 'Rent', description: 'December rent', paymentMethod: 'CASH', amount: 300 }])
    if (path === '/api/stock-movements') return json([{ id: 1, movementDate: `${TODAY}T08:00:00Z`, movementType: 'SALE', quantity: -1, closingBalance: 4, notes: 'Dress sold' }])
    return json([])
  })
}

test('the four Daily Log forms send the right request and clear after success', async ({ page }) => {
  const posts: { url: string; body: Record<string, unknown> }[] = []
  await mockApi(page, posts)
  await page.goto('/daily-log')

  // Sale (cash)
  await expect(page.locator('#sale-product-select option')).toHaveCount(2)
  await expect(page.getByTestId('expense-form')).toBeHidden()
  await page.getByTestId('sale-product-select').selectOption('3')
  await page.getByTestId('sale-quantity-input').fill('2')
  await page.getByTestId('sale-receipt').fill('0042')
  await page.getByTestId('sale-submit').click()
  await expect(page.getByText('Sale recorded successfully!')).toBeVisible()
  expect(posts[0].url).toBe('/api/sales')
  expect(posts[0].body).toMatchObject({ paymentType: 'CASH', cashAmount: 25, creditAmount: 0, receiptRef: '0042', items: [{ productId: 3, quantity: 2, unitPrice: 12.5 }] })
  await expect(page.getByTestId('sale-product-select')).toHaveValue('')
  await expect(page.getByTestId('sale-receipt')).toHaveValue('')

  // Expense
  await page.getByRole('button', { name: /Record Expense/i }).click()
  await expect(page.getByTestId('daily-log-sale-form')).toBeHidden()
  await page.getByTestId('expense-category').selectOption('Logistics')
  await page.getByTestId('expense-amount').fill('150.00')
  await page.getByPlaceholder('Clear reason for expense').fill('Import customs clearance fee')
  await page.getByTestId('expense-submit').click()
  await expect(page.getByText('Expense recorded successfully!')).toBeVisible()
  expect(posts[1]).toMatchObject({ url: '/api/expenses', body: { category: 'Logistics', amount: 150, description: 'Import customs clearance fee', paymentMethod: 'CASH' } })
  await expect(page.getByTestId('expense-amount')).toHaveValue('')
  await expect(page.getByTestId('expense-category')).toHaveValue('Logistics')

  // Debtor payment
  await page.getByRole('button', { name: /Debtor Payment/i }).click()
  await page.locator('#select-debtor').selectOption('4')
  await page.getByTestId('debtor-payment-amount').fill('10')
  await page.getByTestId('debtor-submit').click()
  await expect(page.getByText('Debtor payment received successfully!')).toBeVisible()
  expect(posts[2]).toMatchObject({ url: '/api/debtors/4/payment', body: { amount: 10, notes: null } })

  // Creditor payment
  await page.getByRole('button', { name: /Creditor Payment/i }).click()
  await page.locator('#select-creditor').selectOption('6')
  await page.getByTestId('creditor-payment-amount').fill('7.5')
  await page.locator('#creditor-payment-notes').fill('part')
  await page.getByTestId('creditor-submit').click()
  await expect(page.getByText('Creditor payment made successfully!')).toBeVisible()
  expect(posts[3]).toMatchObject({ url: '/api/creditors/6/payment', body: { amount: 7.5, notes: 'part' } })
  expect(posts).toHaveLength(4)
})

test('a refused entry keeps what was typed, and a tab switch does not lose it', async ({ page }) => {
  const posts: { url: string; body: Record<string, unknown> }[] = []
  await mockApi(page, posts, (path) => (path === '/api/sales' ? 'Insufficient stock for A3' : path.startsWith('/api/debtors/') ? 'Payment is more than the balance' : null))
  await page.goto('/daily-log')

  await expect(page.locator('#sale-product-select option')).toHaveCount(2)
  await page.getByTestId('sale-product-select').selectOption('3')
  await page.getByTestId('sale-quantity-input').fill('9')
  await page.getByTestId('sale-payment-type').selectOption('CREDIT')
  await page.locator('#credit-account').selectOption('new')
  await page.getByTestId('sale-customer-name').fill('New Customer')
  await page.getByTestId('sale-submit').click()
  await expect(page.getByText('Insufficient stock for A3')).toBeVisible()
  await expect(page.getByTestId('sale-quantity-input')).toHaveValue('9')
  await expect(page.getByTestId('sale-customer-name')).toHaveValue('New Customer')

  await page.getByRole('button', { name: /Debtor Payment/i }).click()
  await page.locator('#select-debtor').selectOption('4')
  await page.getByTestId('debtor-payment-amount').fill('25')
  await page.getByTestId('debtor-submit').click()
  await expect(page.getByText('Payment is more than the balance')).toBeVisible()
  await expect(page.getByTestId('debtor-payment-amount')).toHaveValue('25')

  await page.getByRole('button', { name: /Record Sale/i }).click()
  await expect(page.getByTestId('sale-quantity-input')).toHaveValue('9')
  await expect(page.getByTestId('sale-customer-name')).toHaveValue('New Customer')
})

test('report switching shows each typed report', async ({ page }) => {
  await mockApi(page, [])
  await setReportOwnerCookie(page)
  await page.goto('/reports')
  await expect(page.getByText('Dress').first()).toBeVisible()
  await page.getByTestId('report-tab-expenses').click()
  await expect(page.getByText('December rent')).toBeVisible()
  await page.getByTestId('report-tab-cash').click()
  await expect(page.getByText('$220.00')).toBeVisible()
  await expect(page.getByText('Not counted').first()).toBeVisible()
  await page.getByTestId('report-tab-debtors').click()
  await expect(page.getByText('Sam')).toBeVisible()
  await page.getByTestId('report-tab-creditors').click()
  await expect(page.getByText('Supplier Co')).toBeVisible()
  await page.getByTestId('report-tab-closing').click()
  await expect(page.getByText('All counted')).toBeVisible()
  await page.getByTestId('report-tab-ledger').click()
  await expect(page.getByText('Dress sold')).toBeVisible()
  await page.getByTestId('report-tab-sales').click()
  await expect(page.getByText('No sales transactions logged.')).toBeVisible()
  await expect(page.getByTestId('print-report-button')).toBeEnabled()
})

test('a report whose answer is the wrong shape says so instead of showing an empty table', async ({ page }) => {
  await mockApi(page, [])
  await page.route('**/api/debtors', (route) => route.fulfill({ json: { unexpected: true } }))
  await setReportOwnerCookie(page)
  await page.goto('/reports')
  await page.getByTestId('report-tab-debtors').click()
  await expect(page.getByText('Debtors report unavailable')).toBeVisible()
  await expect(page.getByTestId('print-report-button')).toBeDisabled()
})
