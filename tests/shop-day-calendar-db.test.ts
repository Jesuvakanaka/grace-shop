// ZP-1125: the switch day S. The migration never fails a deploy, stores S only when nothing is counted on S or later,
// and the row can never be changed or removed. One day function: no money path builds a day by hand any more.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import prisma from '../src/lib/db'
import { getShopCalendar } from '../src/lib/shop-day-db'

const ROOT = path.join(__dirname, '..')
const SQL = fs.readFileSync(path.join(ROOT, 'prisma', 'migrations', '20261130010000_harare_shop_days', 'migration.sql'), 'utf8')

/** The migration as single statements (a $$ function body stays whole). Comments dropped. */
function statements(sql: string): string[] {
  const lines = sql.split('\n').filter((l) => !/^\s*--/.test(l))
  const out: string[] = []
  let cur = ''
  let inBody = false
  for (const l of lines) {
    cur += `${l}\n`
    if ((l.match(/\$\$/g) ?? []).length % 2 === 1) inBody = !inBody
    if (!inBody && /;\s*$/.test(l)) { out.push(cur.trim()); cur = '' }
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Tomorrow's date in Harare, as the migration computes it. */
const harareTomorrow = (now = Date.now()) => new Date(now + 2 * 3_600_000 + 86_400_000).toISOString().slice(0, 10)

const SCHEMA = `zp1125_mig_${Date.now().toString(36)}`

/** Run the migration in a fresh schema that has only the two tables it looks at, after `seed`. */
async function migrateScratch(seed: string[] = []): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`)
    await tx.$executeRawUnsafe(`CREATE SCHEMA "${SCHEMA}"`)
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${SCHEMA}"`)
    await tx.$executeRawUnsafe(`CREATE TABLE "CashPosition" (id SERIAL PRIMARY KEY, "cashDate" TIMESTAMP(3) NOT NULL UNIQUE)`)
    await tx.$executeRawUnsafe(`CREATE TABLE "DayClosing" (id SERIAL PRIMARY KEY, "closingDate" TIMESTAMP(3) NOT NULL UNIQUE)`)
    for (const s of seed) await tx.$executeRawUnsafe(s)
    for (const s of statements(SQL)) await tx.$executeRawUnsafe(s)
    const rows = await tx.$queryRawUnsafe<{ d: string }[]>(`SELECT to_char("harareDaysFrom", 'YYYY-MM-DD') AS d FROM "BusinessCalendar"`)
    return rows[0]?.d ?? null
  })
}

after(async () => {
  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`)
  await prisma.$disconnect()
})

describe('the migration chooses S once and never fails a deploy', () => {
  test('a database with no days counted from tomorrow on: S is tomorrow in Harare', async () => {
    const before = harareTomorrow()
    const s = await migrateScratch()
    assert.ok(s === before || s === harareTomorrow(), `${s} is tomorrow in Harare`)
  })
  test('today open at the switch (counted on the UTC rule) still gets S: today stays a UTC day', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const s = await migrateScratch([`INSERT INTO "CashPosition" ("cashDate") VALUES ('${today}')`, `INSERT INTO "DayClosing" ("closingDate") VALUES ('${today}')`])
    assert.ok(s && s > today)
  })
  test('a cash position already dated S or later: no row, no error, the shop stays on UTC days', async () => {
    const s = harareTomorrow()
    assert.strictEqual(await migrateScratch([`INSERT INTO "CashPosition" ("cashDate") VALUES ('${s}')`]), null)
  })
  test('a day closing dated after S: no row, no error', async () => {
    assert.strictEqual(await migrateScratch([`INSERT INTO "DayClosing" ("closingDate") VALUES ('2099-01-01')`]), null)
  })
  test('the migration has no step that can fail on existing data, and running it twice changes nothing', async () => {
    assert.doesNotMatch(SQL.replace(/^\s*--.*$/gm, ''), /\b(ALTER TABLE|UPDATE "|DELETE FROM|DROP TABLE|NOT VALID)\b/i)
    const first = await migrateScratch()
    const again = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${SCHEMA}"`)
      for (const s of statements(SQL)) await tx.$executeRawUnsafe(s)
      return (await tx.$queryRawUnsafe<{ d: string }[]>(`SELECT to_char("harareDaysFrom", 'YYYY-MM-DD') AS d FROM "BusinessCalendar"`)).map((r) => r.d)
    })
    assert.deepStrictEqual(again, [first])
  })
  test('the row cannot be changed, removed or emptied, and there is only ever one', async () => {
    await migrateScratch()
    for (const bad of [
      `UPDATE "BusinessCalendar" SET "harareDaysFrom" = '2030-01-01'`,
      `DELETE FROM "BusinessCalendar"`,
      `TRUNCATE "BusinessCalendar"`,
      `INSERT INTO "BusinessCalendar" (id, "harareDaysFrom") VALUES (2, '2030-01-01')`,
    ]) {
      await assert.rejects(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${SCHEMA}"`)
        await tx.$executeRawUnsafe(bad)
      }), /fixed and cannot be changed|BusinessCalendar_one_row|check constraint/, bad)
    }
  })
})

describe('S in this database', () => {
  test('the migrated test database has its S, and the database refuses to move it', async () => {
    const cal = await getShopCalendar(prisma)
    assert.match(cal.harareFrom ?? '', /^\d{4}-\d{2}-\d{2}$/)
    await assert.rejects(prisma.$executeRawUnsafe(`UPDATE "BusinessCalendar" SET "harareDaysFrom" = "harareDaysFrom" + 1`), /fixed and cannot be changed/)
    await assert.rejects(prisma.businessCalendar.deleteMany({}), /fixed and cannot be changed/)
    assert.strictEqual((await getShopCalendar(prisma)).harareFrom, cal.harareFrom)
    const row = await prisma.businessCalendar.findUniqueOrThrow({ where: { shopKey: 'vyra' } })
    assert.strictEqual(row.harareDaysFrom.toISOString().slice(0, 10), cal.harareFrom)
  })
})

// ───────────────────────── sweeps ─────────────────────────

function files(dir: string, ext = /\.(ts|tsx|js|mjs|cjs)$/): string[] {
  const abs = path.join(ROOT, dir)
  if (!fs.existsSync(abs)) return []
  if (fs.statSync(abs).isFile()) return [dir]
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []))
}

/** The money paths (ZP-1125 condition 3): their libraries, routes and screens. */
const MONEY_PATHS = [
  'src/lib/sales-ledger.ts', 'src/lib/sale-ledger-db.ts', 'src/lib/cash-position.ts', 'src/lib/cash.ts', 'src/lib/sales.ts',
  'src/lib/sale-refunds.ts', 'src/lib/expenses.ts', 'src/lib/closing.ts', 'src/lib/dashboard.ts', 'src/lib/stock.ts',
  'src/lib/debtors.ts', 'src/lib/creditors.ts', 'src/lib/import/importer.ts', 'src/lib/import/mappers',
  'src/lib/marketing/sale-attribution.ts',
  'src/app/api/cash', 'src/app/api/closing', 'src/app/api/sales', 'src/app/api/sale-refunds', 'src/app/api/expenses',
  'src/app/api/stock-movements', 'src/app/api/dashboard', 'src/app/api/debtors', 'src/app/api/creditors', 'src/app/api/import',
  'src/app/api/shop-day', 'src/app/api/marketing/sales-report',
  'src/app/(admin)/page.tsx', 'src/app/(admin)/cash', 'src/app/(admin)/closing', 'src/app/(admin)/sales', 'src/app/(admin)/expenses',
  'src/app/(admin)/daily-log', 'src/app/(admin)/reports', 'src/app/(admin)/stock-ledger', 'src/app/(admin)/debtors', 'src/app/(admin)/creditors',
  'src/components/sales', 'src/components/MoneyNav.tsx', 'src/components/QuickActionSheet.tsx',
]
/** Columns that hold a money moment or a stored day. Any file under src that uses one is found by the sweep. */
const DAY_COLUMNS = /\b(saleDate|expenseDate|movementDate|transactionDate|refundDate|cashDate|closingDate)\b/
/** Files that use those columns without making days, each with the reason. Everything else is swept. */
const NOT_DAY_MAKERS: Record<string, string> = {
  'src/lib/shop-day.ts': 'the one day function itself',
  'src/lib/marketing/selling-profile.ts': 'sales in a rolling 90 days back from now: moments, not shop days',
  'src/lib/marketing/segments.ts': 'rolling month windows back from now, and comparing one moment with another',
  'src/lib/marketing/followups.ts': 'a due time a set number of days after the sale moment',
  'src/lib/marketing/enquiries.ts': "reads one sale's status and moment to link a reply",
  'src/lib/capture/approve.ts': 'stamps a stock movement with the moment now',
  'src/lib/import/august-trip/prisma-store.ts': 'stamps a stock movement with the moment now',
  'src/lib/products.ts': 'stamps a stock movement with the moment now',
  'src/components/marketing/TruthPanel.tsx': "shows a sale's moment in Harare time",
}
/** Ways of making a day out of a moment by hand, or reading the server's or browser's zone. */
const HAND_MADE_DAY = [
  /new Date\(\s*`[^`]*T(00:00:00|23:59:59)(\.\d+)?`\s*\)/, /Date\.parse\(\s*`[^`]*T(00:00:00|23:59:59)(\.\d+)?`\s*\)/,
  /\bstartOfDay\b/, /\bendOfDay\b/, /\.setHours\(/, /\.setUTCHours\(/, /\.getFullYear\(/, /\.getMonth\(/, /\.getDate\(/,
  /\.getUTCFullYear\(/, /\.getUTCDate\(/, /toISOString\(\)\s*\.\s*(split|slice|substring)\(/, /\bformat\([^)]*yyyy-MM-dd/,
  /new Date\(\s*(dateStr|date|day|startDateStr|endDateStr)\s*\)/,
]

/** The listed money paths, plus every file under src that uses a money date column and is not named above. */
function swept(): string[] {
  const listed = MONEY_PATHS.flatMap((p) => files(p))
  const found = files('src').filter((f) => !(f in NOT_DAY_MAKERS) && DAY_COLUMNS.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
  return [...new Set([...listed, ...found])].sort()
}

describe('one day function', () => {
  test('the money paths exist, so the sweep below is not empty', () => {
    const all = swept()
    assert.ok(all.length >= 40, `${all.length} files`)
    for (const p of ['src/lib/closing.ts', 'src/lib/sales-ledger.ts', 'src/app/(admin)/closing/page.tsx', 'src/app/api/cash/route.ts']) assert.ok(all.includes(p), p)
  })
  test('the sweep finds itself: every file under src that uses a money date column is swept or named with a reason', () => {
    const using = files('src').filter((f) => DAY_COLUMNS.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
    assert.ok(using.includes('src/lib/marketing/results-truth-db.ts'), 'found without being listed')
    for (const [f, why] of Object.entries(NOT_DAY_MAKERS)) {
      assert.ok(using.includes(f), `${f} no longer uses a money date column: take it off the list`)
      assert.ok(why.length > 10, f)
    }
    for (const f of swept()) assert.ok(!(f in NOT_DAY_MAKERS), f)
  })
  test('no money-path file builds a day from a moment by hand: they all ask shop-day', () => {
    const found: string[] = []
    for (const f of swept()) {
      const text = fs.readFileSync(path.join(ROOT, f), 'utf8')
      text.split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return
        for (const re of HAND_MADE_DAY) if (re.test(line)) found.push(`${f}:${i + 1}: ${line.trim()}`)
      })
    }
    assert.deepStrictEqual(found, [])
  })
  test('the day rules live in shop-day.ts only, and only shop-day-db.ts reads the switch day', () => {
    const src = files('src').concat(files('scripts'))
    const readers = src.filter((f) => /businessCalendar\.|"BusinessCalendar"/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
    assert.deepStrictEqual(readers, ['src/lib/shop-day-db.ts'])
  })
  test('no code changes or removes the switch day', () => {
    const hits = files('src').concat(files('scripts'), files('prisma', /\.(js|ts)$/)).filter((f) => {
      const t = fs.readFileSync(path.join(ROOT, f), 'utf8')
      return /businessCalendar\.(update|updateMany|upsert|delete|deleteMany|create|createMany)\b/.test(t) || /(UPDATE|DELETE FROM|TRUNCATE|INSERT INTO)\s+"?BusinessCalendar/i.test(t)
    })
    assert.deepStrictEqual(hits, [])
  })
})
