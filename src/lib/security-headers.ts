// ZP-495: what a browser is told about safety on every answer of a server with several businesses. Pure.
// Grace Shop's own server is not changed by this: src/proxy.ts and the server (server/vyra.ts) use it only there.
import type { IncomingMessage, ServerResponse } from 'node:http'

/** The parts of a page may come from the shop's own address only, and only scripts this answer names may run. */
export function pagePolicy(nonce: string, o: { dev?: boolean; ads?: boolean } = {}): string {
  const ads = o.ads ? ' https://connect.facebook.net https://www.facebook.com' : ''
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${o.dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'", // sizes and colours are written on the elements; no script can hide there
    `img-src 'self' blob: data:${ads}`,
    "media-src 'self' blob:",
    `connect-src 'self'${ads}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/** For every answer that does not say something else itself. */
export const BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  // 30 days and this address only: a customer may bring an address of their own, and take it elsewhere again.
  'Strict-Transport-Security': 'max-age=2592000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
})

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
/** Answers what no browser sends: an address that cannot be read, or a method the app does not know. Next would answer with a breakdown (500). */
export function refuseNonsense(req: IncomingMessage, res: ServerResponse): boolean {
  let status = METHODS.has(req.method ?? '') ? 0 : 405
  try { decodeURIComponent((req.url ?? '/').split('?')[0]) } catch { status ||= 400 }
  if (status) res.writeHead(status, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(status === 400 ? 'Bad Request' : 'Method Not Allowed')
  return status > 0
}

/** Adds them when the answer starts, so a header that the answer has already is neither doubled nor changed. */
export function withBaseHeaders(res: ServerResponse): void {
  const start = res.writeHead
  res.writeHead = function (this: ServerResponse, ...args: unknown[]) {
    if (!res.headersSent) for (const [name, value] of Object.entries(BASE_HEADERS)) if (!res.hasHeader(name)) res.setHeader(name, value)
    return Reflect.apply(start, res, args)
  } as typeof res.writeHead
}
