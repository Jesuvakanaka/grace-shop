// ZP-1558, ZP-992: what a customer sees at a website that is offline because it is not paid for or its owner stopped it. The
// server answers it before the app does, so no page, picture or list of that website is served. It never says why.
import type { ServerResponse } from 'node:http'
import type { PrismaClient } from '@prisma/client'
import type { Website } from '@/lib/business-context'
import { websiteIsOnline } from './service'

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export const closedPage = (name: string, colour: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${safe(name)}</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff;color:#1d1c1a;font:18px/1.5 system-ui,sans-serif;border-top:8px solid ${/^#[0-9a-f]{6}$/.test(colour) ? colour : '#57534a'};box-sizing:border-box}
main{max-width:30rem;padding:32px 24px;text-align:center}h1{font-size:30px;line-height:1.2;margin:0 0 16px;overflow-wrap:anywhere}p{margin:0 0 8px}</style></head><body><main><h1>${safe(name)}</h1><p>This shop is closed for now.</p><p>Please come back another time.</p></main></body></html>`

/** Answers, and returns true, when this website is offline. */
export async function answerIfClosed(db: PrismaClient, website: Website, res: ServerResponse): Promise<boolean> {
  if (await websiteIsOnline(db, website.id)) return false
  // 503: search engines wait and keep the address, as the shop may be back at any time.
  res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '86400', 'x-robots-tag': 'noindex' }).end(closedPage(website.name, website.mainColour))
  return true
}
