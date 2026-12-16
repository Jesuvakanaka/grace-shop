import { isShopDay } from './shop-day'

const totals = ['totalStockQty', 'totalStockValue', 'totalPotentialSales', 'todaySales',
  'todayExpenses', 'expectedCash', 'cashVariance', 'creditOutstanding', 'creditorsOutstanding',
  'estimatedGrossProfit', 'todayCreditSales', 'todayRefunds'] as const

type StockItem = { id: number; itemNumber: string; productName: string; currentQuantity: number; imageUrl: string | null }
export type DashboardData = Record<typeof totals[number], number> & { today: string; lowStockItems: StockItem[] }
export type DashboardState = { status: 'loading' | 'failed' | 'expired' } | { status: 'ready'; data: DashboardData }

export async function loadDashboard(fetcher: () => Promise<Response>): Promise<DashboardState> {
  try {
    const response = await fetcher()
    if (response.status === 401) return { status: 'expired' }
    if (!response.ok) return { status: 'failed' }
    const data: DashboardData = await response.json()
    if (!isShopDay(data.today) || !totals.every(k => Number.isFinite(data[k]))
      || !Array.isArray(data.lowStockItems) || !data.lowStockItems.every(item =>
        Number.isInteger(item.id) && typeof item.productName === 'string' && typeof item.itemNumber === 'string'
        && Number.isInteger(item.currentQuantity) && (item.imageUrl === null || typeof item.imageUrl === 'string'))) {
      return { status: 'failed' }
    }
    return { status: 'ready', data }
  } catch {
    return { status: 'failed' }
  }
}
