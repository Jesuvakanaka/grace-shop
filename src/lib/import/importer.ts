import { changeVariantStock } from '../products/variant-stock'
import { validatePayment } from '@/lib/ledger-validation'
import { lockLedger, requireOpenDay } from '@/lib/ledger-write'
import { prisma } from '@/lib/db';
import { receiptKey } from '@/lib/sales';
import { ensureCashPosition } from '@/lib/cash-position';
import { importedInstant } from '@/lib/shop-day';
import { closedDayExpenseMessage, closedDayOf } from '@/lib/expenses';
import { parseWorkbook, parseSheet } from './parser';
import { detectDocumentType, DOCUMENT_TYPES } from './detector';
import { mapProductListRow, type MapResult } from './mappers/product-list';
import { mapOpeningStockRow } from './mappers/opening-stock';
import { mapSalesRow, mapExpenseRow, mapDebtorRow, mapCreditorRow } from './mappers/business-control';
import { validateProductRow, type ValidationResult } from './validators/product';
import { validateOpeningStockRow } from './validators/stock';
import { validateSaleRow, validateExpenseRow, validateDebtorRow, validateCreditorRow } from './validators/transactions';

export async function processImport(buffer: Buffer, filename: string, userId: string) {
  const workbook = parseWorkbook(buffer);
  const detection = detectDocumentType(workbook);

  if (detection.documentType === DOCUMENT_TYPES.UNKNOWN) {
    throw new Error('Unknown document type. Could not determine how to process this file.');
  }

  // Pre-fetch products for validation if necessary
  const existingProducts = new Map<string, unknown>();
  if (detection.documentType === DOCUMENT_TYPES.PRODUCT_LIST || detection.documentType === DOCUMENT_TYPES.OPENING_STOCK) {
    const products = await prisma.product.findMany();
    products.forEach(p => existingProducts.set(p.itemNumber, p));
  }

  const importDocument = await prisma.importDocument.create({
    data: {
      filename,
      documentType: detection.documentType,
      status: 'DRAFT',
      importedBy: userId
    }
  });

  const rowResults: (ValidationResult & { rowNumber: number; data: unknown })[] = [];
  const summary = { total: 0, ready: 0, warnings: 0, errors: 0 };

  const processSheetRows = async <T>(
    sheetName: string, mapFn: (row: Record<string, unknown>, index: number) => MapResult<T>,
    validateFn: (row: T | null, products: typeof existingProducts) => ValidationResult, type: string,
  ) => {
    const rawRows = parseSheet(workbook, sheetName);
    summary.total += rawRows.length;

    for (let i = 0; i < rawRows.length; i++) {
      const raw = rawRows[i];
      // Skip empty rows (header parsing might return empty objects if not careful)
      if (Object.keys(raw).length === 0) continue;

      const { mapped, warnings: mapWarnings } = mapFn(raw, i + 2); // i+2 assuming 1 header row
      const validation = validateFn(mapped, existingProducts);
      
      const allWarnings = [...mapWarnings, ...validation.warnings];
      let status = validation.status;
      if (status === 'READY' && allWarnings.length > 0) status = 'WARNING';

      if (status === 'READY') summary.ready++;
      else if (status === 'WARNING') summary.warnings++;
      else summary.errors++;

      const importRow = await prisma.importRow.create({
        data: {
          importDocumentId: importDocument.id,
          rowNumber: i + 2,
          sheetName,
          detectedRecordType: type,
          status,
          rawData: JSON.stringify(raw),
          mappedData: mapped ? JSON.stringify(mapped) : null
        }
      });

      const allErrors = validation.errors || [];
      
      for (const msg of allErrors) {
        await prisma.importError.create({
          data: {
            importDocumentId: importDocument.id,
            importRowId: importRow.id,
            errorType: 'ERROR',
            errorMessage: msg
          }
        });
      }

      for (const msg of allWarnings) {
        await prisma.importError.create({
          data: {
            importDocumentId: importDocument.id,
            importRowId: importRow.id,
            errorType: 'WARNING',
            errorMessage: msg
          }
        });
      }

      rowResults.push({
        rowNumber: i + 2,
        data: mapped,
        status,
        errors: allErrors,
        warnings: allWarnings
      });
    }
  };

  if (detection.documentType === DOCUMENT_TYPES.PRODUCT_LIST) {
    await processSheetRows(detection.detectedSheets[0], mapProductListRow, validateProductRow, 'PRODUCT');
  } else if (detection.documentType === DOCUMENT_TYPES.OPENING_STOCK) {
    await processSheetRows(detection.detectedSheets[0], mapOpeningStockRow, validateOpeningStockRow, 'STOCK');
  } else if (detection.documentType === DOCUMENT_TYPES.BUSINESS_CONTROL) {
    for (const sheet of detection.detectedSheets) {
      const lowerSheet = sheet.toLowerCase();
      if (lowerSheet.includes('sales')) await processSheetRows(sheet, mapSalesRow, validateSaleRow, 'SALE');
      else if (lowerSheet.includes('expense')) await processSheetRows(sheet, mapExpenseRow, validateExpenseRow, 'EXPENSE');
      else if (lowerSheet.includes('debtor')) await processSheetRows(sheet, mapDebtorRow, validateDebtorRow, 'DEBTOR');
      else if (lowerSheet.includes('creditor')) await processSheetRows(sheet, mapCreditorRow, validateCreditorRow, 'CREDITOR');
    }
  }

  return {
    importDocumentId: importDocument.id,
    documentType: detection.documentType,
    rows: rowResults,
    summary
  };
}

export async function confirmImport(importDocumentId: number, exchangeRate?: number, actor?: string) {
  const document = await prisma.importDocument.findUnique({
    where: { id: importDocumentId },
    include: { rows: true }
  });

  if (!document) throw new Error('Import document not found');
  if (document.status !== 'DRAFT') throw new Error('Can only confirm DRAFT imports');

  let importedRows = 0;
  let skippedRows = 0;
  const errors: string[] = [];

  await prisma.$transaction(async (tx) => {
    await lockLedger(tx)
    const current = await tx.importDocument.findUniqueOrThrow({ where: { id: importDocumentId } })
    if (current.status !== 'DRAFT') throw new Error('Import already processed')
    for (const row of document.rows) {
      if (row.status === 'ERROR') {
        skippedRows++;
        continue;
      }

      const mapped = row.mappedData ? JSON.parse(row.mappedData as string) : null;
      if (!mapped) continue;

      try {
        if (document.documentType === DOCUMENT_TYPES.PRODUCT_LIST) {
          const unitCostRmb = mapped.unitCostRmb || 0;
          const unitCostUsd = mapped.unitCostUsd || (exchangeRate ? unitCostRmb * exchangeRate : 0);
          const sellingPriceRmb = mapped.sellingPriceRmb || unitCostRmb * 2;
          const sellingPriceUsd = mapped.sellingPriceUsd || unitCostUsd * 2;
          const openingQuantity = mapped.openingQuantity || 0;

          const existing = await tx.product.findUnique({ where: { itemNumber: mapped.itemNumber }, select: { id: true } })
          const product = await tx.product.upsert({
            where: { itemNumber: mapped.itemNumber },
            update: {
              productName: mapped.productName,
              unitCostRmb,
              unitCostUsd,
              sellingPriceRmb,
              sellingPriceUsd,
              sourceImportId: document.id,
              sourceFilename: document.filename,
              sourceSheetName: row.sheetName,
              sourceRowNumber: row.rowNumber
            },
            create: {
              itemNumber: mapped.itemNumber,
              productName: mapped.productName,
              unitCostRmb,
              unitCostUsd,
              sellingPriceRmb,
              sellingPriceUsd,
              openingQuantity,
              currentQuantity: openingQuantity,
              sourceImportId: document.id,
              sourceFilename: document.filename,
              sourceSheetName: row.sheetName,
              sourceRowNumber: row.rowNumber
            }
          });

          if (!existing && openingQuantity > 0) {
            await tx.stockMovement.create({
              data: {
                productId: product.id,
                movementDate: new Date(),
                movementType: 'OPENING_BALANCE',
                quantity: openingQuantity,
                openingBalance: 0,
                closingBalance: openingQuantity,
                notes: 'Opening stock from product list import',
                createdBy: actor ?? document.importedBy,
                sourceImportId: document.id
              }
            });
          }
        } else if (document.documentType === DOCUMENT_TYPES.OPENING_STOCK) {
          if (!mapped.itemNumber && !mapped.productName) throw new Error('Specify an item number')
          const products = await tx.product.findMany({
            where: mapped.itemNumber ? { itemNumber: mapped.itemNumber } : { productName: mapped.productName },
            select: { id: true }, take: 2,
          })
          if (products.length !== 1) throw new Error('Specify a unique item number')
          const productId = products[0].id
          const variant = mapped.sku ? await tx.productVariant.findFirst({
            where: { productId, sku: String(mapped.sku).trim().toUpperCase() },
          }) : null
          if (mapped.sku && !variant) throw new Error('Unknown SKU for this item')
          const quantity = mapped.openingQuantity
          if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error('Invalid opening quantity')
          await changeVariantStock(tx, {
            productId, variantId: variant?.id, movementDate: importedInstant(mapped.date) ?? new Date(),
            movementType: 'OPENING_BALANCE', quantity, notes: 'Opening stock import',
            sourceImportId: document.id, createdBy: actor ?? document.importedBy,
          })
        } else if (document.documentType === DOCUMENT_TYPES.BUSINESS_CONTROL) {
          if (row.detectedRecordType === 'SALE') {
            // ZP-1118 (MM-13-AC1): a sale with a receipt number already recorded (typed in or imported before)
            // is not imported again; without one, the import row itself is the key, so re-running it adds nothing.
            const externalRef = receiptKey(mapped.receiptRef) ?? `import-row:${row.id}`;
            if (await tx.sale.findUnique({ where: { externalRef }, select: { id: true } })) {
              await tx.importRow.update({ where: { id: row.id }, data: { status: 'SKIPPED', errorMessage: 'Already recorded (same receipt).' } });
              skippedRows++;
              continue;
            }
            // ZP-1126: the sales mapper stores `amount` and `date`; rows saved before then may hold the sale's own names.
            const sale = importedSaleFields(mapped);
            const payment = validatePayment(sale.paymentType, sale.totalAmount, sale.cashAmount, sale.creditAmount);
            await requireOpenDay(tx, sale.saleDate);
            await tx.sale.create({
              data: {
                externalRef,
                ...sale,
                ...payment,
                customerName: mapped.customerName,
                customerPhone: mapped.customerPhone,
                notes: mapped.notes
              }
            });
            // The cash part goes into that day's till, as a sale typed in the daily log does.
            if (payment.cashAmount > 0) {
              const pos = await ensureCashPosition(tx, sale.saleDate);
              await tx.cashPosition.update({ where: { id: pos.id }, data: { cashSales: { increment: payment.cashAmount }, expectedClosingCash: { increment: payment.cashAmount } } });
            }
          } else if (row.detectedRecordType === 'EXPENSE') {
            // ZP-1127: the expenses mapper writes `date`; older stored rows may hold `expenseDate`.
            const expenseDate = importedExpenseDate(mapped);
            // A closed day's figures are final: the row is refused with a reason, like a sale row for a closed day.
            const closedDay = await closedDayOf(tx, expenseDate);
            if (closedDay) throw new Error(closedDayExpenseMessage(closedDay, 'import'));
            await tx.expense.create({
              data: {
                expenseDate,
                category: mapped.category || 'Other',
                description: mapped.description,
                amount: mapped.amount || 0,
                paymentMethod: mapped.paymentMethod || 'CASH',
                paidTo: mapped.paidTo,
                notes: mapped.notes
              }
            });
          } else if (row.detectedRecordType === 'DEBTOR') {
            await tx.debtor.create({
              data: {
                customerName: mapped.customerName,
                phoneNumber: mapped.phoneNumber,
                totalCreditAmount: mapped.totalCreditAmount || 0,
                totalPaid: mapped.totalPaid || 0,
                outstandingBalance: mapped.outstandingBalance || 0,
                status: mapped.status || 'OPEN'
              }
            });
          } else if (row.detectedRecordType === 'CREDITOR') {
            await tx.creditor.create({
              data: {
                creditorName: mapped.creditorName,
                phoneNumber: mapped.phoneNumber,
                description: mapped.description,
                totalAmountOwed: mapped.totalAmountOwed || 0,
                totalPaid: mapped.totalPaid || 0,
                outstandingBalance: mapped.outstandingBalance || 0,
                status: mapped.status || 'OPEN'
              }
            });
          }
        }
        importedRows++;
      } catch (e) {
        skippedRows++;
        errors.push(`Row ${row.rowNumber}: ${e instanceof Error ? e.message : 'Import failed'}`);
      }
    }

    await tx.importDocument.update({
      where: { id: importDocumentId },
      data: { status: 'COMPLETED', completedAt: new Date(), importedRows, skippedRows }
    });
  }, {
    maxWait: 10_000,
    timeout: 120_000
  });

  return { importedRows, skippedRows, errors };
}

export async function cancelImport(importDocumentId: number) {
  return prisma.importDocument.update({
    where: { id: importDocumentId },
    data: { status: 'CANCELLED' }
  });
}

export async function getImportHistory() {
  return prisma.importDocument.findMany({
    orderBy: { createdAt: 'desc' }
  });
}

export async function getImportDetail(importDocumentId: number) {
  return prisma.importDocument.findUnique({
    where: { id: importDocumentId },
    include: {
      rows: {
        include: { errors: true }
      }
    }
  });
}

/**
 * ZP-1127: the date of an imported expense row. The expenses mapper writes `date`; rows stored before may hold
 * `expenseDate`. A date alone stays on that day; a date with a time is Harare time (ZP-1125). No date means today.
 */
export function importedExpenseDate(mapped: Record<string, unknown>, now = new Date()): Date {
  return importedInstant(mapped.date ?? mapped.expenseDate) ?? now
}

/**
 * ZP-1126: the sale fields of an imported sales row. The mapper writes `amount` and `date`; older stored rows may use
 * `totalAmount` and `saleDate`. A row with no payment split is a cash sale of its whole amount. No date means today.
 */
export function importedSaleFields(mapped: Record<string, unknown>, now = new Date()) {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const totalAmount = num(mapped.amount ?? mapped.totalAmount);
  const dateRaw = mapped.date ?? mapped.saleDate;
  // ZP-1125: a date alone stays at 00:00 UTC (the same shop day under both rules); a time is Harare time.
  const saleDate = importedInstant(dateRaw) ?? now;
  const split = mapped.cashAmount !== undefined || mapped.creditAmount !== undefined;
  const cashAmount = split ? num(mapped.cashAmount) : totalAmount;
  const creditAmount = split ? num(mapped.creditAmount) : 0;
  const paymentType = (typeof mapped.paymentType === 'string' && mapped.paymentType) || (creditAmount > 0 ? (cashAmount > 0 ? 'MIXED' : 'CREDIT') : 'CASH');
  return { saleDate, totalAmount, cashAmount, creditAmount, paymentType };
}
