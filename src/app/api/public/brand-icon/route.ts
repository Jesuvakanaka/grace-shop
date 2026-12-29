// ZP-975: GET /api/public/brand-icon?size=192 (or ?as=svg): a shop's browser-tab and home-screen icon, drawn from its
// logo, or from the first letter of its name when it has none. 404 for VYRA, which has its own icon files. Public.
import { brandInitial, isVyra } from '@/lib/brand'
import { currentBrand } from '@/lib/business-context'
import { getImageStorage } from '@/lib/storage/images'
import { isValidImageKey } from '@/lib/storage/keys'
import { shadesOf } from '@/lib/websites/colours'

export const dynamic = 'force-dynamic'

const SIZES = [180, 192, 512]
const HEADERS = { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" }
const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

async function draw(size: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  const brand = currentBrand()
  const logo = brand.logoKey && isValidImageKey(brand.logoKey) ? await getImageStorage().get(brand.logoKey) : null
  if (logo) {
    const bytes = Buffer.from(await new Response(logo.stream).arrayBuffer())
    const inner = Math.round(size * 0.8)
    const pad = Math.floor((size - inner) / 2)
    const picture = await sharp(bytes, { failOn: 'error' }).resize(inner, inner, { fit: 'contain', background: '#ffffff00' }).png().toBuffer()
    return sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([{ input: picture, left: pad, top: pad }]).png().toBuffer()
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="${brand.colours ? shadesOf(brand.colours).button : '#5F7A1F'}"/><text x="50" y="69" font-family="sans-serif" font-size="56" text-anchor="middle" fill="#ffffff">${escapeXml(brandInitial(brand))}</text></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

export async function GET(request: Request): Promise<Response> {
  if (isVyra(currentBrand())) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  const query = new URL(request.url).searchParams
  const size = Number(query.get('size') ?? 180)
  if (!SIZES.includes(size)) return new Response('"size" must be 180, 192 or 512', { status: 400, headers: { 'Cache-Control': 'no-store' } })
  try {
    const png = await draw(size)
    if (query.get('as') !== 'svg') return new Response(new Uint8Array(png), { headers: { ...HEADERS, 'Content-Type': 'image/png' } })
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><image width="${size}" height="${size}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`
    return new Response(svg, { headers: { ...HEADERS, 'Content-Type': 'image/svg+xml' } })
  } catch (error) {
    console.error('Shop icon failed', error instanceof Error ? error.message : error)
    return new Response('Icon unavailable', { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
