// What the server in front of the app answers itself, before the app sees the request: a website that is closed or still
// private, the owner's private look at it, and the shop pages of the back office's own address. Server only.
import type { ServerResponse } from 'node:http'
import type { PrismaClient } from '@prisma/client'
import type { Website } from '@/lib/business-context'
import { websiteIsOnline } from '@/lib/plans/service'
import { LOOK_PARAM, lookKept, type LookRequest, lookFor, readLook } from './look'

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export const doorPage = (name: string, colour: string, lines: string[], owner = ''): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${safe(name)}</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff;color:#1d1c1a;font:18px/1.5 system-ui,sans-serif;border-top:8px solid ${/^#[0-9a-f]{6}$/.test(colour) ? colour : '#57534a'};box-sizing:border-box}
main{max-width:30rem;padding:32px 24px;text-align:center}h1{font-size:30px;line-height:1.2;margin:0 0 16px;overflow-wrap:anywhere}p{margin:0 0 8px}small{display:block;margin-top:32px;color:#57534a;font-size:15px}</style></head><body><main><h1>${safe(name)}</h1>${lines.map((l) => `<p>${safe(l)}</p>`).join('')}${owner ? `<small>${safe(owner)}</small>` : ''}</main></body></html>`

/** `here`: the website at this address, or null at the back office. Answers and returns null, or says which look the visitor has. Call it with the business set. */
export async function frontDoor(db: PrismaClient, req: { url: string; cookie?: string }, here: Website | null, websites: Website[], res: ServerResponse): Promise<{ look: Extract<LookRequest, { look: unknown }>['look'] } | null> {
  const path = new URL(req.url, 'http://x').pathname
  if (!here) {
    // The shop as customers see it is at its own address only, where a closed or private website is held back.
    const home = websites.find((w) => w.wholeCatalogue) ?? websites[0]
    if (home && (path === '/site' || path.startsWith('/site/'))) { res.writeHead(303, { location: `https://${home.host}${req.url.slice('/site'.length) || '/'}`, 'cache-control': 'no-store' }).end(); return null }
    if (websites.some((w) => !w.open) && /^\/api\/public\/(?!brand-icon)/.test(path)) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not Found'); return null }
    return { look: null }
  }
  const closed = (lines: string[], owner?: string) => {
    // 503: search engines wait and keep the address, as the shop may open or be back at any time.
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '86400', 'x-robots-tag': 'noindex' }).end(doorPage(here.name, here.mainColour, lines, owner))
    return null
  }
  // It never says why.
  if (here.open && !(await websiteIsOnline(db, here.id))) return closed(['This shop is closed for now.', 'Please come back another time.'])
  const look = await lookFor(req, here)
  if ('redirect' in look) {
    const token = new URL(req.url, 'http://x').searchParams.get(LOOK_PARAM)
    if (!here.open && token && (await readLook(token, here.id))) await db.website.updateMany({ where: { id: here.id, seenAt: null }, data: { seenAt: new Date() } })
    res.writeHead(303, look.redirect).end()
    return null
  }
  if (!here.open) {
    if (!(await lookKept(req.cookie, here.id))) return closed(['This shop opens soon.'], 'Is it yours? In your back office go to Website, choose this website, and tap "Look at it privately".')
    // Seen by its owner only, so nothing on the way may keep it.
    res.setHeader('x-robots-tag', 'noindex')
  }
  return look
}
