// ZP-1200: public product feed (CSV) for Meta Catalog / Google Merchant Center. 404 until the owner switches it on.
import { serveFeed } from '@/lib/marketing/feed-route'
import { inRequestStore } from '@/lib/shop-key'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => inRequestStore(() => serveFeed(request, 'csv'))
