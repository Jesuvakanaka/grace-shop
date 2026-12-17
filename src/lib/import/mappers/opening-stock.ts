import { getValueByHeaders, MapResult } from './product-list';
import { importedInstant } from '@/lib/shop-day';

export interface MappedOpeningStock {
  sku?: string;
  itemNumber?: string;
  productName?: string;
  openingQuantity: number;
  date?: Date;
}

export function mapOpeningStockRow(
  row: Record<string, unknown>,
  rowNumber: number
): MapResult<MappedOpeningStock> {
  const warnings: string[] = [];

  const itemNumber = getValueByHeaders(row, ['Item No', 'Item Number', 'No', '#']);
  const productName = getValueByHeaders(row, ['Product Name', 'Product', 'Name', 'Description']);
  const openingQuantityRaw = getValueByHeaders(row, ['Opening Stock', 'Opening Qty', 'Opening Balance', 'Qty']);
  const dateRaw = getValueByHeaders(row, ['Date']);

  const openingQuantity = openingQuantityRaw !== undefined ? Number(openingQuantityRaw) : NaN;
  
  let date: Date | undefined = undefined;
  if (dateRaw) {
    // ZP-1125: a date alone stays at 00:00 UTC; a date with a time (or a spreadsheet date number) is read as Harare time.
    const parsedDate = importedInstant(dateRaw);
    if (parsedDate) {
      date = parsedDate;
    } else {
      warnings.push(`Invalid date format for row ${rowNumber}.`);
    }
  }

  const mapped: MappedOpeningStock = {
    sku: getValueByHeaders(row, ['Variant SKU', 'SKU'])?.toString().trim().toUpperCase(),
    itemNumber: itemNumber?.toString(),
    productName: productName?.toString(),
    openingQuantity,
    date
  };

  return { mapped, warnings };
}
