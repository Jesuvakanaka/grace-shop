// ZP-1200: public product feed (RSS 2.0 with the g: namespace). 404 until the owner switches it on.
import { serveFeed } from '@/lib/marketing/feed-route'
import { inRequestStore } from '@/lib/shop-key'

export const dynamic = 'force-dynamic'

export const GET = (request: Request) => inRequestStore(() => serveFeed(request, 'xml'))
