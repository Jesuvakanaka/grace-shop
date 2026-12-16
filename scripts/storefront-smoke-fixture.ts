// ZP-1158: the catalogue the storefront smoke test (tests/smoke) browses. Test databases only (GRACE_ENV=test and a
// database on this machine). Idempotent: it only creates or updates its own rows (item numbers SMOKE-*, slugs smoke-*,
// categories smoke-*), so it can run on the CI database after the unit tests.
//
//   GRACE_ENV=test npm run smoke:fixture && npm run build && npm run test:smoke
import sharp from 'sharp'
import prisma from '../src/lib/db'
import { saveProductImage } from '../src/lib/storage/images'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { checkDestructiveDbAllowed } = require('./lib/db-safety')

/** A plain portrait photo in one colour, made here so the repository carries no image files for it. */
async function photo(r: number, g: number, b: number): Promise<Uint8Array> {
  return sharp({ create: { width: 600, height: 800, channels: 3, background: { r, g, b } } }).jpeg({ quality: 80 }).toBuffer()
}

export const SMOKE_PIECES = [
  { n: 1, name: 'Smoke denim pinafore', category: 'smoke-dresses', price: 'SHOW_PRICE', quantity: 4, photos: 2 },
  { n: 2, name: 'Smoke linen dress', category: 'smoke-dresses', price: 'ASK_FOR_PRICE', quantity: 1, photos: 1 },
  { n: 3, name: 'Smoke wrap skirt', category: 'smoke-dresses', price: 'SHOW_PRICE', quantity: 0, photos: 1 },
  { n: 4, name: 'Smoke silk blouse', category: 'smoke-dresses', price: 'SHOW_PRICE', quantity: 3, photos: 1 },
  { n: 5, name: 'Smoke men shirt', category: 'smoke-men', price: 'SHOW_PRICE', quantity: 2, photos: 1 },
] as const

async function main() {
  if (process.env.GRACE_ENV !== 'test') throw new Error('Only on a test database (GRACE_ENV=test).')
  const safe = checkDestructiveDbAllowed(process.env)
  if (!safe.allowed) throw new Error(`Refused: ${safe.reason}`)

  const categories = new Map<string, number>()
  for (const [i, c] of [{ slug: 'smoke-dresses', name: 'Smoke dresses', last: false }, { slug: 'smoke-men', name: 'Smoke men', last: true }].entries()) {
    const row = await prisma.category.upsert({
      where: { slug: c.slug },
      update: { published: true },
      create: { slug: c.slug, name: c.name, published: true, sortOrder: 900 + i, showLastInFeed: c.last },
    })
    categories.set(c.slug, row.id)
  }

  for (const p of SMOKE_PIECES) {
    const images = []
    for (let k = 0; k < p.photos; k++) images.push(await saveProductImage(await photo(40 + p.n * 30, 60 + k * 50, 120)))
    const data = {
      productName: p.name,
      publicName: p.name,
      slug: `smoke-piece-${p.n}`,
      publicDescription: `${p.name}, for the storefront smoke test.`,
      published: true,
      publishedAt: new Date(Date.UTC(2026, 0, p.n)),
      priceDisplay: p.price,
      sellingPriceUsd: 20 + p.n,
      currentQuantity: p.quantity,
      categoryId: categories.get(p.category)!,
      imageUrl: images[0].url,
    }
    const product = await prisma.product.upsert({ where: { itemNumber: `SMOKE-${p.n}` }, update: data, create: { itemNumber: `SMOKE-${p.n}`, ...data } })
    for (const [k, img] of images.entries()) {
      await prisma.productImage.upsert({
        where: { productId_imageKey: { productId: product.id, imageKey: img.key } },
        update: {},
        create: { productId: product.id, imageKey: img.key, alt: `${p.name}, photo ${k + 1}`, sortOrder: k, isPrimary: k === 0 },
      })
    }
  }
  // An old address of piece 1, which must redirect to its current one.
  const first = await prisma.product.findUniqueOrThrow({ where: { itemNumber: 'SMOKE-1' } })
  await prisma.productSlugRedirect.upsert({ where: { oldSlug: 'smoke-old-pinafore' }, update: { productId: first.id }, create: { oldSlug: 'smoke-old-pinafore', productId: first.id } })
  console.log(`Storefront smoke fixture: ${SMOKE_PIECES.length} published pieces in 2 categories.`)
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
