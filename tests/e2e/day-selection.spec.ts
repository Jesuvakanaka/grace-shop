// ZP-1153: a slow answer for an earlier selection never shows, prints or saves under the newer one.
// Simulated API responses only (no database): Monday's answer is held until Tuesday's has been shown.
import { test, expect, type Page, type Route } from '@playwright/test'

const MON = '2026-12-14'
const TUE = '2026-12-15'

/** A gate that holds a response until the test opens it. */
function gate() {
  let open!: () => void
  const opened = new Promise<void>((r) => { open = r })
  return { open, opened }
}

const closingOf = (day: string) => day === MON
  ? { status: 'DRAFT', openingCash: 10, totalCashSales: 111, expectedClosingCash: 121, actualCountedCash: 100, cashVariance: -21, stockNotes: 'Monday notes', signOffName: 'Mon Manager', closingNotes: 'Monday remarks', reviewed: 'mon' }
  : { status: 'DRAFT', openingCash: 20, totalCashSales: 200, expectedClosingCash: 220, actualCountedCash: 220, cashVariance: 0, stockNotes: 'Tuesday notes', signOffName: 'Tue Manager', closingNotes: 'Tuesday remarks', reviewed: 'tue' }
const cashOf = (day: string) => day === MON
  ? { openingCash: 10, cashSales: 111, expectedClosingCash: 121, actualCountedCash: 100, variance: -21, otherCashIn: 0, notes: 'Monday till' }
  : { openingCash: 20, cashSales: 200, expectedClosingCash: 220, actualCountedCash: 220, variance: 0, otherCashIn: 0, notes: 'Tuesday till' }

async function mockApi(page: Page, opts: { holdMonday?: Promise<void>; holdReport?: (path: string, url: URL) => Promise<void> | void; posts?: unknown[] }) {
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (body: unknown) => route.fulfill({ json: body })
    if (path === '/api/auth/session') return json({ user: { id: 1, role: 'OWNER', username: 'test', fullName: 'Test Owner' } })
    if (path === '/api/shop-day') return json({ today: TUE, label: 'Tuesday 15 December 2026' })
    const day = url.searchParams.get('date')
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      opts.posts?.push(body)
      return json(path === '/api/cash' ? cashOf(body.date) : { ...closingOf(body.dateStr), id: 7 })
    }
    if (day === MON && opts.holdMonday) await opts.holdMonday
    await opts.holdReport?.(path, url)
    if (path === '/api/closing') return json(closingOf(day ?? TUE))
    if (path === '/api/cash') return json(cashOf(day ?? TUE))
    if (path === '/api/products') return json([{ id: 1, itemNumber: 'A1', productName: 'Alpha' }, { id: 2, itemNumber: 'B2', productName: 'Beta' }])
    if (path === '/api/stock-movements') {
      const id = url.searchParams.get('productId')
      return json([{ id: Number(id), movementDate: `${TUE}T08:00:00Z`, movementType: 'SALE', quantity: -1, closingBalance: 4, notes: id === '1' ? 'Alpha move' : 'Beta move' }])
    }
    return json([])
  })
}

test('Closing: Monday answering after Tuesday leaves Tuesday on screen and in the saved draft', async ({ page }) => {
  const monday = gate()
  const posts: Record<string, unknown>[] = []
  await mockApi(page, { holdMonday: monday.opened, posts })
  const mondayAsked = page.waitForRequest((r) => r.url().includes(`/api/closing?date=${MON}`))
  await page.goto('/closing')
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')

  await page.getByTestId('closing-date').fill(MON)
  await mondayAsked
  await page.getByTestId('closing-date').fill(TUE)
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')
  monday.open()
  await page.waitForTimeout(500)

  await expect(page.getByTestId('closing-date')).toHaveValue(TUE)
  await expect(page.getByTestId('closing-expected-cash')).toHaveText('$220.00')
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')
  await expect(page.getByTestId('closing-signoff-name')).toHaveValue('Tue Manager')
  await expect(page.locator('#stock-verification-notes')).toHaveValue('Tuesday notes')
  await expect(page.getByText('Monday', { exact: false })).toHaveCount(0)

  await page.getByTestId('closing-save-draft').click()
  await expect(page.getByText('Closing draft saved successfully!')).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(posts[0]).toMatchObject({ dateStr: TUE, actualCountedCash: 220, stockNotes: 'Tuesday notes', signOffName: 'Tue Manager', closingNotes: 'Tuesday remarks', reviewed: 'tue' })
})

test('Closing: a day that fails to load clears the previous day and cannot be saved', async ({ page }) => {
  await mockApi(page, {})
  await page.route(`**/api/closing?date=${MON}`, (route) => route.fulfill({ status: 500, json: { error: 'Database unavailable' } }))
  await page.goto('/closing')
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')
  await page.getByTestId('closing-date').fill(MON)
  await expect(page.getByText('Database unavailable')).toBeVisible()
  await expect(page.getByTestId('closing-save-draft')).toHaveCount(0)
  await expect(page.getByText('$220.00')).toHaveCount(0)
  // The day picker stays, so the owner can move back to a day that loads.
  await page.getByTestId('closing-date').fill(TUE)
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')
})

test('Cash: Monday answering after Tuesday leaves Tuesday on screen and in the saved till', async ({ page }) => {
  const monday = gate()
  const posts: Record<string, unknown>[] = []
  await mockApi(page, { holdMonday: monday.opened, posts })
  const mondayAsked = page.waitForRequest((r) => r.url().includes(`/api/cash?date=${MON}`))
  await page.goto('/cash')
  await expect(page.getByText('$220.00').first()).toBeVisible()

  await page.getByTestId('cash-date').fill(MON)
  await mondayAsked
  await page.getByTestId('cash-date').fill(TUE)
  await expect(page.getByText('$220.00').first()).toBeVisible()
  monday.open()
  await page.waitForTimeout(500)

  await expect(page.getByTestId('cash-date')).toHaveValue(TUE)
  await expect(page.getByText('$121.00')).toHaveCount(0)
  await page.getByTestId('cash-save-button').click()
  await expect(page.getByText('Cash position updated successfully!')).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(posts[0]).toMatchObject({ date: TUE, fields: { openingCash: 20, actualCountedCash: 220, notes: 'Tuesday till' } })
})

test('Reports: a fast report-type change and a fast ledger product change show the newer choice', async ({ page }) => {
  const cashReport = gate()
  const alphaLedger = gate()
  await mockApi(page, {
    holdReport: async (path, url) => {
      if (path === '/api/cash') await cashReport.opened
      if (path === '/api/stock-movements' && url.searchParams.get('productId') === '1') await alphaLedger.opened
    },
  })
  await page.goto('/reports')
  await expect(page.getByTestId('print-report-button')).toBeEnabled()

  // Cash is slow; Closing is chosen before it answers.
  await page.getByTestId('report-tab-cash').click()
  await expect(page.getByTestId('print-report-button')).toBeDisabled()
  await page.getByTestId('report-tab-closing').click()
  await expect(page.getByText('End-of-Day Sign-off Report', { exact: false })).toBeVisible()
  cashReport.open()
  await page.waitForTimeout(300)
  await expect(page.getByText('End-of-Day Sign-off Report', { exact: false })).toBeVisible()
  await expect(page.getByText('Daily Cash Position Audit', { exact: false })).toHaveCount(0)
  await expect(page.getByTestId('print-report-button')).toBeEnabled()

  // Alpha's ledger is slow; Beta is chosen before it answers.
  await page.getByTestId('report-tab-ledger').click()
  await expect(page.getByTestId('print-report-button')).toBeDisabled()
  await page.locator('#report-product').selectOption('2')
  await expect(page.getByText('Beta move')).toBeVisible()
  alphaLedger.open()
  await page.waitForTimeout(300)
  await expect(page.getByText('Beta move')).toBeVisible()
  await expect(page.getByText('Alpha move')).toHaveCount(0)
})

test('Closing: a sale during closing is explained, the old count is cleared and the day stays open (ZP-1686)', async ({ page }) => {
  await mockApi(page, {})
  const posts: string[] = []
  await page.route('**/api/closing**', (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    posts.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status: 409, json: { error: 'Figures changed.' } })
  })
  await page.goto('/closing')
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('220')
  await page.locator('#closing-remarks').fill('Typed just now')
  await page.getByTestId('closing-close-button').click()
  await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Close day' }).click()
  await expect(page.getByText('The earlier count was $220.00', { exact: false })).toBeVisible()
  await expect(page.getByTestId('closing-actual-cash')).toHaveValue('')
  await expect(page.locator('#closing-remarks')).toHaveValue('Typed just now')
  await expect(page.getByTestId('closing-close-button')).toBeDisabled()
  expect(posts).toEqual(['/api/closing'])
})
