'use server'

// ZP-982: the products of a customer's list as this website shows them now. A server action is a public POST endpoint:
// the argument is checked, and it answers only from this website's own cached public catalogue, so a product of another
// website or business, a hidden one or a made-up one is simply not there.
import { headers } from 'next/headers'
import { hostRoutingConfigFromEnv } from '@/lib/host-routing'
import { isValidSlug } from '@/lib/storefront-model/slug'
import { getPublishedProductBySlug } from './index'
import { LIST_MAX, type ListProduct } from './enquiry-list'
import { SITE_ROUTES, sitePath } from './paths'
import { splitOptions } from './product-enquiry'
import { productAbsoluteUrl } from './product-route'
import { getSiteBase } from './site-base'

/** By the address the customer kept: a product whose address changed since is found under the old one. */
export async function loadListAction(input: unknown): Promise<Record<string, ListProduct>> {
  const slugs = Array.isArray(input) ? [...new Set(input.filter(isValidSlug))].slice(0, LIST_MAX) : []
  const [base, h] = await Promise.all([getSiteBase(), headers()])
  const storefrontHosts = hostRoutingConfigFromEnv().storefrontHosts
  const found = await Promise.all(slugs.map(async (slug): Promise<[string, ListProduct] | null> => {
    let r = await getPublishedProductBySlug(slug)
    if (r && 'redirectTo' in r) r = await getPublishedProductBySlug(r.redirectTo)
    if (!r || !('product' in r)) return null
    const p = r.product
    const image = p.images[0]
    return [slug, {
      slug: p.slug, name: p.name, href: sitePath(base, SITE_ROUTES.product(p.slug)), url: productAbsoluteUrl({ slug: p.slug, storefrontHosts, host: h.get('host') }),
      priceUsd: p.priceUsd, image: image ? { src: image.url, srcSet: image.srcSet } : null, colours: splitOptions(p.colours), sizes: splitOptions(p.sizes), ...(p.sizesOut?.length ? { sizesOut: p.sizesOut } : {}), ...(p.coloursOut?.length ? { coloursOut: p.coloursOut } : {}), ...(p.pairsOut?.length ? { pairsOut: p.pairsOut } : {}), ...(p.priceDiffs?.length ? { priceDiffs: p.priceDiffs } : {}),
      availability: p.availability, preOrder: p.preOrder?.label ?? null, ref: p.ref ?? null,
    }]
  }))
  return Object.fromEntries(found.filter((x) => x !== null))
}
