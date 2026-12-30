import { formatShopDay } from '@/lib/shop-day'

/** "3 January 2027" */
export const dayText = (key: string): string => formatShopDay(key).replace(/^\S+ /, '')
