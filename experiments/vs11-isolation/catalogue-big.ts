// ZP-981 / ZP-982: the customer website keeps its whole catalogue in memory. This measures what that costs at 1,000,
// 10,000 and 20,000 products with three photos each, on a throwaway PostgreSQL database with made-up products.
// It measures the reading and the choosing of a page (src/lib/storefront/queries.ts and catalogue.ts) as a website of
// one business does it. NOT measured here: a website's own prices and photos laid over the products (per-website
// offers), the pages themselves, and a real server's memory limit.
//   npx tsx experiments/vs11-isolation/catalogue-big.ts [out.json]
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { loadPublicCatalogue } from '@/lib/storefront/queries'
import { selectProducts } from '@/lib/storefront/catalogue'

const ROOT = path.resolve(__dirname, '../..'), ADMIN = process.env.VS11_ADMIN_URL ?? 'postgresql://grace:grace_ci_only@localhost:5432/postgres'
const DB = 'vs11_big_catalogue', SIZES = [1000, 10_000, 20_000]
const url = (db: string) => { const u = new URL(ADMIN); u.pathname = `/${db}`; return u.toString() }
const admin = async (sql: string) => { const db = new PrismaClient({ datasources: { db: { url: ADMIN } } }); try { await db.$executeRawUnsafe(sql) } finally { await db.$disconnect() } }
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024)
const heap = () => { (globalThis as { gc?: () => void }).gc?.(); return process.memoryUsage().heapUsed }

async function main() {
  await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await admin(`CREATE DATABASE ${DB}`)
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: ROOT, env: { ...process.env, DATABASE_URL: url(DB), DIRECT_URL: url(DB) }, stdio: 'pipe' })
  const db = new PrismaClient({ datasources: { db: { url: url(DB) } }, log: [] })
  const out: object[] = []
  try {
    const category = (await db.category.create({ data: { name: 'Everything', slug: 'everything', published: true } })).id
    let have = 0
    for (const size of SIZES) {
      while (have < size) {
        const from = have, n = Math.min(2000, size - have); have += n
        await db.product.createMany({ data: Array.from({ length: n }, (_, k) => { const i = from + k; return { itemNumber: `BIG-${i + 1}`, productName: `Piece ${i + 1} linen shirt with a longer name`, slug: `piece-${i + 1}`, published: true, publishedAt: new Date(), categoryId: category, openingQuantity: (i % 7) + 1, currentQuantity: (i % 7) + 1, sellingPriceUsd: 10 + (i % 50), publicDescription: 'A made-up description of ordinary length, two sentences or so. It says what the piece is made of and how it fits.' } }) })
        const made = (await db.product.findMany({ where: { itemNumber: { in: Array.from({ length: n }, (_, k) => `BIG-${from + k + 1}`) } }, select: { id: true } })).map((p) => p.id)
        await db.productImage.createMany({ data: made.flatMap((id) => ['', '-b', '-c'].map((x, k) => ({ productId: id, imageKey: `products/big-${id}${x}.webp`, sortOrder: k, isPrimary: k === 0 }))) })
      }
      await db.$executeRawUnsafe('ANALYZE')
      const before = heap()
      const loads: number[] = []; let catalogue = await loadPublicCatalogue(db)
      for (let round = 0; round < 3; round++) { const t = performance.now(); catalogue = await loadPublicCatalogue(db); loads.push(Math.round(performance.now() - t)) }
      const kept = heap() - before
      const pages: number[] = []
      for (let round = 0; round < 20; round++) { const t = performance.now(); selectProducts(catalogue, { page: 1 + (round % 5) }); pages.push(performance.now() - t) }
      const json = JSON.stringify(catalogue).length
      const line = { products: size, inCatalogue: catalogue.products.length, loadMs: loads, pageMsWorst: Number(Math.max(...pages).toFixed(1)), heapMb: mb(kept), jsonMb: Number((json / 1024 / 1024).toFixed(1)) }
      out.push(line); console.log(JSON.stringify(line))
    }
  } finally { await db.$disconnect(); await admin(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`) }
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 2))
}
main().then(() => process.exit(0), (e: unknown) => { console.error(e); process.exit(1) })
