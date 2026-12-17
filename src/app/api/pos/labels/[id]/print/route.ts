import { toSVG } from 'bwip-js/node'
import { authorizePos } from '@/lib/pos/access'
import { findLabel } from '@/lib/pos/labels'

function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizePos(request, 'labels')
  if (!auth.ok) return auth.response
  const id = Number((await context.params).id)
  const item = Number.isInteger(id) && id > 0 && id <= 2147483647 ? await findLabel({ id }) : null
  const headers = { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/html; charset=utf-8' }
  if (!item) return new Response('Label unavailable or retired', { status: 404, headers })
  const text = item.labelCode
  const qrOptions = { bcid: 'qrcode', text, eclevel: 'M', scale: 3, padding: 10 }
  const qr = toSVG(qrOptions)
  const bars = toSVG({ bcid: 'code128', text, height: 12, scale: 2, paddingwidth: 12 })
  const options = [item.colour, item.size].filter(Boolean).join(' · ')
  // Allow room for the quiet zones and avoid compressing long Code 128 tags.
  const width = Math.max(76, Math.ceil((11 * (text.length + 3) + 26) * 0.25))
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vyara · Print label</title>
<style>
*{box-sizing:border-box}body{font:14px system-ui;margin:0;color:black;background:#f2f3f4}
nav{margin:24px auto;text-align:center}button{padding:12px 24px;background:#102231;color:white;border:0;border-radius:8px;cursor:pointer}
main{width:${width}mm;background:white;margin:auto;padding:3mm;break-inside:avoid;overflow-wrap:anywhere}
header{display:flex;align-items:center;justify-content:space-between}b{letter-spacing:2px}strong{display:block;font-size:18px}
svg{display:block;width:100%;height:auto}header svg{width:25mm;flex:none}
footer{text-align:center;font:12px monospace} @page{margin:0}
@media print{nav{display:none}body{background:white}main{margin:0}}
</style><nav><button onclick="window.print()">Print label</button>
<p>Print at 100% on paper at least ${width} mm wide. Choose copies in the print dialog.</p></nav>
<main><header><div><b>VYARA</b><br>${escapeText(item.productName)}<br>${escapeText(options)}
<strong>USD ${item.sellingPriceUsd.toFixed(2)}</strong></div>${qr}</header>
${bars}<footer>${escapeText(text)} · SKU ${escapeText(item.sku)}</footer></main></html>`, { headers })
}
