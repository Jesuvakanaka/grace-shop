// ZP-1200: the unsubscribe link in every email and text. PUBLIC (no sign-in): the signed token IS the permission.
// ZP-1164: GET ?t=<token> changes nothing. It shows a page with one Unsubscribe button (or JSON with Accept:
// application/json or ?format=json), because mail security scanners open every link in an email before the reader
// does. POST unsubscribes: the button on that page, and one-click unsubscribe from mail apps (RFC 8058). It only ever
// writes OPTED_OUT, and works even when the hub is switched off.
import { currentBrand } from '@/lib/business-context'
import prisma from '@/lib/db'
import { applyUnsubscribe, checkUnsubscribeToken } from '@/lib/marketing/unsubscribe'

export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

const shopName = () => escapeHtml(currentBrand().name)

const page = (title: string, body: string, status: number, extra = '') =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:Arial,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5"><h1>${title}</h1><p>${body}</p>${extra}</body></html>`,
    { status, headers: { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8' } },
  )

const invalid = (asJson: boolean) => asJson
  ? Response.json({ ok: false, error: 'This link is not valid.' }, { status: 400, headers: HEADERS })
  : page('This link is not valid', 'The link may be incomplete. Reply STOP to any message from us, or contact the shop, and we will remove you.', 400)

const failed = (asJson: boolean) => asJson
  ? Response.json({ ok: false, error: 'Something went wrong. Please try again.' }, { status: 500, headers: HEADERS })
  : page('Something went wrong', 'Please try the link again in a few minutes.', 500)

/** ZP-1164: the page a link opens. Nothing is changed until the button is pressed (a POST to this same address). */
function confirmPage(token: string): Response {
  const t = escapeHtml(token)
  const button = `<form method="post" action="?t=${escapeHtml(encodeURIComponent(token))}"><input type="hidden" name="t" value="${t}"><button type="submit" style="font-size:1rem;padding:0.6rem 1.4rem;cursor:pointer">Unsubscribe</button></form>`
  return page(`Unsubscribe from ${shopName()} messages?`, `Press the button to stop these messages from ${shopName()}.`, 200, button)
}

async function handle(request: Request, token: string | null, asJson: boolean): Promise<Response> {
  let result: 'done' | 'already' | 'invalid'
  try {
    result = await applyUnsubscribe(prisma, token)
  } catch (error) {
    console.error('Unsubscribe failed', error instanceof Error ? error.message : error)
    return failed(asJson)
  }
  if (result === 'invalid') return invalid(asJson)
  return asJson
    ? Response.json({ ok: true, status: result === 'done' ? 'unsubscribed' : 'already_unsubscribed' }, { headers: HEADERS })
    : page('You are unsubscribed', `You will not get these messages from ${shopName()} any more. If this was a mistake, just tell the shop and we will add you back.`, 200)
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const asJson = url.searchParams.get('format') === 'json' || (request.headers.get('accept') ?? '').includes('application/json')
  const token = url.searchParams.get('t')
  let check: 'valid' | 'invalid'
  try {
    check = await checkUnsubscribeToken(prisma, token)
  } catch (error) {
    console.error('Unsubscribe check failed', error instanceof Error ? error.message : error)
    return failed(asJson)
  }
  if (check === 'invalid') return invalid(asJson)
  return asJson
    ? Response.json({ ok: true, status: 'confirm', how: 'POST to this address to unsubscribe.' }, { headers: HEADERS })
    : confirmPage(token as string)
}

export async function POST(request: Request) {
  const url = new URL(request.url)
  let token = url.searchParams.get('t')
  if (!token) {
    try {
      const form = await request.formData()
      const t = form.get('t')
      token = typeof t === 'string' ? t : null
    } catch {
      token = null
    }
  }
  const wantsPage = (request.headers.get('accept') ?? '').includes('text/html') && url.searchParams.get('format') !== 'json'
  return handle(request, token, !wantsPage)
}
