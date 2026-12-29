import type { MetadataRoute } from 'next';
import { BRAND_ICON_PATH, brandTitle, isVyra } from '@/lib/brand';
import { requestBrand } from '@/lib/request-brand';
import { shadesOf } from '@/lib/websites/colours';

// Installing the site as an app (VYRA brand: olive theme, cream background): it opens the
// storefront (/site, redirected to / on a storefront host). The scope is the whole origin so
// staff sign-in from the menu stays in the app; the id keeps earlier installs (start_url /) the same app.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await requestBrand();
  const own = !isVyra(brand);
  const shades = brand.colours && shadesOf(brand.colours);
  return {
    name: brand.name,
    short_name: brand.name,
    description: brandTitle(brand),
    id: '/',
    start_url: '/site',
    scope: '/',
    display: 'standalone',
    background_color: shades?.page ?? '#EDE6D3',
    theme_color: shades?.button ?? '#5F7A1F',
    // Another shop's icons are drawn from its logo (src/proxy.ts sends /icon.svg and the others there).
    icons: own ? [192, 512].map((n) => ({ src: `${BRAND_ICON_PATH}?size=${n}`, sizes: `${n}x${n}`, type: 'image/png' })) : [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/brand/vyra-icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/vyra-icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/brand/vyra-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
