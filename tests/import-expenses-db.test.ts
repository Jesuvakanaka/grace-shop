// ZP-1127: an imported expense keeps the date in the sheet (the mapper writes `date`; it used to be read as
// `expenseDate`, so every imported expense was saved with the day of the import). Against DATABASE_URL. Only touches
// rows it creates: import documents named zp1127-*, expenses described "ZP1127 …".
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import prisma from '../src/lib/db'
import { confirmImport, importedExpenseDate } from '../src/lib/import/importer'
import { mapExpenseRow } from '../src/lib/import/mappers/business-control'
import { ClosedDayError, createExpense, getExpenses } from '../src/lib/expenses'
import { formatShopDay, shopDayDate, shopDayOf } from '../src/lib/shop-day'
import { getShopCalendar, shopToday } from '../src/lib/shop-day-db'

const docIds: number[] = []
const APRIL = { gte: new Date('2032-04-01T00:00:00Z'), lt: new Date('2032-05-01T00:00:00Z') }

async function importRows(rows: Record<string, unknown>[]) {
  const doc = await prisma.importDocument.create({ data: { filename: `zp1127-${docIds.length}.xlsx`, documentType: 'BUSINESS_CONTROL', status: 'DRAFT', importedBy: 'zp1127' } })
  docIds.push(doc.id)
  for (const [i, m] of rows.entries()) {
    await prisma.importRow.create({ data: { importDocumentId: doc.id, rowNumber: i + 2, detectedRecordType: 'EXPENSE', status: 'READY', mappedData: JSON.stringify(m) } })
  }
  return confirmImport(doc.id)
}

after(async () => {
  await prisma.dayClosing.deleteMany({ where: { closingDate: APRIL } })
  await prisma.cashPosition.deleteMany({ where: { cashDate: APRIL } })
  await prisma.expense.deleteMany({ where: { description: { startsWith: 'ZP1127 ' } } })
  await prisma.importRow.deleteMany({ where: { importDocumentId: { in: docIds } } })
  await prisma.importDocument.deleteMany({ where: { id: { in: docIds } } })
  await prisma.$disconnect()
})

describe('importedExpenseDate (pure)', () => {
  test('reads the date the expenses mapper writes', () => {
    const { mapped } = mapExpenseRow({ Description: 'ZP1127 rent', Amount: 120, Date: '2032-03-05' }, 2)
    assert.strictEqual(importedExpenseDate(JSON.parse(JSON.stringify(mapped))).toISOString(), '2032-03-05T00:00:00.000Z')
  })
  test('older stored rows with expenseDate still work', () => {
    assert.strictEqual(importedExpenseDate({ expenseDate: '2032-03-06T00:00:00.000Z' }).toISOString(), '2032-03-06T00:00:00.000Z')
  })
  test('a date with a time is Harare time', () => {
    assert.strictEqual(importedExpenseDate({ date: '2032-03-07 00:30' }).toISOString(), '2032-03-06T22:30:00.000Z')
  })
  test('no date or a bad date means today', () => {
    const now = new Date('2032-03-08T10:00:00Z')
    assert.strictEqual(importedExpenseDate({}, now), now)
    assert.strictEqual(importedExpenseDate({ date: 'not a date' }, now), now)
  })
})

describe('ZP-1127: importing expense rows', () => {
  test('each expense is saved on the date in the sheet, and shows on that day', async () => {
    const rows = [
      mapExpenseRow({ Description: 'ZP1127 rent', Amount: 120, Date: '2032-03-05' }, 2).mapped,
      mapExpenseRow({ Description: 'ZP1127 transport', Amount: 15, 'Expense Date': '2032-03-07 00:30' }, 3).mapped,
    ].map((m) => JSON.parse(JSON.stringify(m)))
    const res = await importRows(rows)
    assert.strictEqual(res.importedRows, 2)
    const saved = await prisma.expense.findMany({ where: { description: { startsWith: 'ZP1127 ' } }, orderBy: { description: 'asc' } })
    assert.deepStrictEqual(saved.map((e) => [e.description, e.expenseDate.toISOString(), e.amount]), [
      ['ZP1127 rent', '2032-03-05T00:00:00.000Z', 120],
      ['ZP1127 transport', '2032-03-06T22:30:00.000Z', 15],
    ])
    const cal = await getShopCalendar(prisma)
    for (const e of saved) {
      const day = shopDayOf(e.expenseDate, cal)
      assert.ok((await getExpenses(day)).some((x) => x.id === e.id), `${e.description} is listed on ${day}`)
    }
    // 2032 is after the switch day, so 00:30 on 7 March in Harare is listed on 7 March.
    assert.strictEqual(shopDayOf(saved[1].expenseDate, cal), '2032-03-07')
  })
})

describe('ZP-1125 follow-up: no expense on a closed day', () => {
  // 10:00 UTC is the same shop day under both rules.
  const at = (day: string) => new Date(`${day}T10:00:00.000Z`)
  test('by hand: a cash or a bank expense on a closed day is refused plainly; the day keeps its figures; an open day still works', async () => {
    await prisma.dayClosing.create({ data: { closingDate: shopDayDate('2032-04-10'), status: 'CLOSED', expectedClosingCash: 100 } })
    for (const paymentMethod of ['CASH', 'BANK']) {
      await assert.rejects(
        createExpense({ expenseDate: at('2032-04-10'), category: 'Other', description: `ZP1127 closed ${paymentMethod}`, amount: 9, paymentMethod }),
        (e: unknown) => e instanceof ClosedDayError && e.day === '2032-04-10' && /^Saturday 10 April 2032 is already closed, so its records cannot change\.$/.test(e.message),
      )
    }
    assert.strictEqual(await prisma.expense.count({ where: { description: { startsWith: 'ZP1127 closed' } } }), 0)
    assert.strictEqual(await prisma.cashPosition.findUnique({ where: { cashDate: shopDayDate('2032-04-10') } }), null)
    const ok = await createExpense({ expenseDate: at('2032-04-11'), category: 'Other', description: 'ZP1127 open day', amount: 9 })
    assert.ok(ok.id)
    assert.strictEqual((await prisma.cashPosition.findUniqueOrThrow({ where: { cashDate: shopDayDate('2032-04-11') } })).expensesPaid, 9)
  })

  test('by hand today (the Daily Log): the line says to record it tomorrow with the real date', async () => {
    const today = await shopToday(prisma)
    const closing = await prisma.dayClosing.create({ data: { closingDate: shopDayDate(today), status: 'CLOSED' } })
    try {
      await assert.rejects(
        createExpense({ expenseDate: new Date(), category: 'Other', description: 'ZP1127 closed today', amount: 4, paymentMethod: 'BANK' }),
        (e: unknown) => e instanceof ClosedDayError && e.day === today && e.message === `Today (${formatShopDay(today)}) is already closed, so nothing more can be added to it. Record it tomorrow and note the real date.`,
      )
    } finally {
      await prisma.dayClosing.delete({ where: { id: closing.id } })
    }
    assert.strictEqual(await prisma.expense.count({ where: { description: 'ZP1127 closed today' } }), 0)
  })

  test('by import: cash and non-cash rows for a closed day are refused with a reason; the rest of the file is imported', async () => {
    await prisma.dayClosing.create({ data: { closingDate: shopDayDate('2032-04-20'), status: 'CLOSED' } })
    const res = await importRows([
      { description: 'ZP1127 imp closed cash', amount: 5, date: '2032-04-20' },
      { description: 'ZP1127 imp closed bank', amount: 6, date: '2032-04-20', paymentMethod: 'BANK' },
      { description: 'ZP1127 imp open', amount: 7, date: '2032-04-21' },
    ])
    assert.strictEqual(res.importedRows, 1)
    assert.strictEqual(res.skippedRows, 2)
    assert.deepStrictEqual(res.errors, [
      'Row 2: 2032-04-20 is already closed, so its expenses cannot change. This row was left out.',
      'Row 3: 2032-04-20 is already closed, so its expenses cannot change. This row was left out.',
    ])
    assert.deepStrictEqual((await prisma.expense.findMany({ where: { description: { startsWith: 'ZP1127 imp' } } })).map((e) => e.description), ['ZP1127 imp open'])
  })
})
