import { parseDecimalToCents, parseDecimalToMilli, parsePercentToBps } from './money.ts';
import type { BoqLineInput, CsvParseError } from './types.ts';

const REQUIRED_COLUMNS = ['line_id', 'clause_ref', 'description', 'unit', 'quantity', 'unit_cost', 'unit_price'] as const;

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((candidate) => candidate.some((cell) => cell.trim().length > 0));
}

function isTruthyFlag(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'y';
}

export function parseBoqCsv(csvText: string): {
  lines: BoqLineInput[];
  errors: CsvParseError[];
} {
  const errors: CsvParseError[] = [];
  const lines: BoqLineInput[] = [];
  const rows = parseCsvRows(csvText.trim());

  if (rows.length === 0) {
    errors.push({ row: 1, column: 'header', message: 'BoQ CSV is empty.' });
    return { lines, errors };
  }

  const headerRow = rows[0] ?? [];
  const headerIndex = new Map<string, number>();
  headerRow.forEach((rawCol, idx) => {
    headerIndex.set(rawCol.trim().toLowerCase(), idx);
  });

  for (const required of REQUIRED_COLUMNS) {
    if (!headerIndex.has(required)) {
      errors.push({ row: 1, column: required, message: `Missing required CSV column "${required}".` });
    }
  }
  if (errors.length > 0) {
    return { lines, errors };
  }

  const seenIds = new Set<string>();

  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r] ?? [];
    const rowNumber = r + 1;
    const get = (col: string): string => {
      const idx = headerIndex.get(col);
      if (idx === undefined) {
        return '';
      }
      return (cells[idx] ?? '').trim();
    };

    const lineId = get('line_id');
    if (!lineId) {
      errors.push({ row: rowNumber, column: 'line_id', message: 'line_id cannot be blank.' });
      continue;
    }
    if (seenIds.has(lineId)) {
      errors.push({ row: rowNumber, column: 'line_id', message: `Duplicate line_id "${lineId}".` });
      continue;
    }
    seenIds.add(lineId);

    const description = get('description');
    if (!description) {
      errors.push({ row: rowNumber, column: 'description', message: 'description cannot be blank.' });
      continue;
    }

    const quantityRaw = get('quantity');
    const unitCostRaw = get('unit_cost');
    const unitPriceRaw = get('unit_price');
    const taxRaw = get('tax_percent') || get('vat_percent') || '0';

    let qtyMilli = 0;
    let unitCostCents = 0;
    let unitPriceCents = 0;
    let taxBps = 0;

    try {
      qtyMilli = parseDecimalToMilli(quantityRaw);
      if (qtyMilli < 0) {
        throw new Error('quantity must be non-negative.');
      }
    } catch (err) {
      errors.push({
        row: rowNumber,
        column: 'quantity',
        message: err instanceof Error ? err.message : 'Invalid quantity.',
      });
      continue;
    }

    try {
      unitCostCents = parseDecimalToCents(unitCostRaw);
      if (unitCostCents < 0) {
        throw new Error('unit_cost must be non-negative.');
      }
    } catch (err) {
      errors.push({
        row: rowNumber,
        column: 'unit_cost',
        message: err instanceof Error ? err.message : 'Invalid unit_cost.',
      });
      continue;
    }

    try {
      unitPriceCents = parseDecimalToCents(unitPriceRaw);
      if (unitPriceCents < 0) {
        throw new Error('unit_price must be non-negative.');
      }
    } catch (err) {
      errors.push({
        row: rowNumber,
        column: 'unit_price',
        message: err instanceof Error ? err.message : 'Invalid unit_price.',
      });
      continue;
    }

    try {
      taxBps = parsePercentToBps(taxRaw);
      if (taxBps < 0 || taxBps > 5000) {
        throw new Error('tax_percent must be between 0 and 50.');
      }
    } catch (err) {
      errors.push({
        row: rowNumber,
        column: 'tax_percent',
        message: err instanceof Error ? err.message : 'Invalid tax percentage.',
      });
      continue;
    }

    lines.push({
      lineId,
      category: get('category') || 'General',
      clauseRef: get('clause_ref'),
      description,
      unit: get('unit') || 'each',
      qtyMilli,
      unitCostCents,
      unitPriceCents,
      taxBps,
      shippingFlag: isTruthyFlag(get('shipping_flag')),
      notes: get('notes'),
    });
  }

  return { lines, errors };
}
