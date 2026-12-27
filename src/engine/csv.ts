import {
  applyBpsCents,
  lineAmountCents,
  parseDecimalToCents,
  parseDecimalToMilli,
  parsePercentToBps,
  type NumericLocale,
} from './money.ts';
import type { BoqLineInput, CsvParseError } from './types.ts';

export const MAX_BOQ_ROWS = 500;
const REQUIRED_COLUMNS = ['line_id', 'clause_ref', 'description', 'unit', 'quantity', 'unit_cost', 'unit_price'] as const;

const SPANISH_HEADER_KEYS = new Set([
  'codigo',
  'código',
  'partida',
  'categoria',
  'categoría',
  'clausula',
  'cláusula',
  'descripcion',
  'descripción',
  'concepto',
  'unidad',
  'ud',
  'cantidad',
  'coste_unitario',
  'costo_unitario',
  'precio_unitario',
  'iva',
  'iva_percent',
  'tipo_iva',
  'transporte',
  'envio',
  'envío',
  'notas',
]);

const COLUMN_ALIASES: Record<string, string> = {
  line_id: 'line_id',
  lineid: 'line_id',
  id: 'line_id',
  codigo: 'line_id',
  'código': 'line_id',
  partida: 'line_id',
  category: 'category',
  categoria: 'category',
  'categoría': 'category',
  clause_ref: 'clause_ref',
  clauseref: 'clause_ref',
  clause: 'clause_ref',
  clausula: 'clause_ref',
  'cláusula': 'clause_ref',
  description: 'description',
  descripcion: 'description',
  'descripción': 'description',
  concepto: 'description',
  unit: 'unit',
  unidad: 'unit',
  ud: 'unit',
  quantity: 'quantity',
  qty: 'quantity',
  cantidad: 'quantity',
  unit_cost: 'unit_cost',
  unitcost: 'unit_cost',
  coste_unitario: 'unit_cost',
  costo_unitario: 'unit_cost',
  unit_price: 'unit_price',
  unitprice: 'unit_price',
  precio_unitario: 'unit_price',
  tax_percent: 'tax_percent',
  taxpercent: 'tax_percent',
  vat_percent: 'tax_percent',
  vatpercent: 'tax_percent',
  iva: 'tax_percent',
  iva_percent: 'tax_percent',
  tipo_iva: 'tax_percent',
  shipping_flag: 'shipping_flag',
  shippingflag: 'shipping_flag',
  transporte: 'shipping_flag',
  envio: 'shipping_flag',
  'envío': 'shipping_flag',
  notes: 'notes',
  notas: 'notes',
};

function stripLeadingBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function detectCsvDelimiter(text: string): ',' | ';' | '\t' {
  const clean = stripLeadingBom(text);
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  let tabs = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      break;
    }
    if (ch === ',') commas += 1;
    else if (ch === ';') semicolons += 1;
    else if (ch === '\t') tabs += 1;
  }
  if (semicolons > commas && semicolons >= tabs && semicolons > 0) {
    return ';';
  }
  if (tabs > commas && tabs > semicolons && tabs > 0) {
    return '\t';
  }
  return ',';
}

interface CsvRowsParseResult {
  rows: string[][];
  error: CsvParseError | null;
}

function parseCsvRowsWithMeta(text: string, delimiter = ','): CsvRowsParseResult {
  const source = stripLeadingBom(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoteStartLine = 1;
  let lineNumber = 1;
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        let k = i + 1;
        while (k < source.length && (source[k] === ' ' || (delimiter !== '\t' && source[k] === '\t'))) {
          k += 1;
        }
        if (k < source.length && source[k] !== delimiter && source[k] !== '\r' && source[k] !== '\n') {
          return {
            rows: [],
            error: {
              row: lineNumber,
              column: 'csv',
              message: `Unexpected character after closing quote on line ${lineNumber}.`,
            },
          };
        }
        i = k;
        continue;
      }
      if (ch === '\r') {
        field += ch;
        lineNumber += 1;
        if (source[i + 1] === '\n') {
          field += '\n';
          i += 2;
        } else {
          i += 1;
        }
        continue;
      }
      if (ch === '\n') {
        field += ch;
        lineNumber += 1;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        return {
          rows: [],
          error: {
            row: lineNumber,
            column: 'csv',
            message: `Unexpected quote inside unquoted field on line ${lineNumber}.`,
          },
        };
      }
      inQuotes = true;
      quoteStartLine = lineNumber;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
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
      lineNumber += 1;
      i += source[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      lineNumber += 1;
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  if (inQuotes) {
    return {
      rows: [],
      error: {
        row: quoteStartLine,
        column: 'csv',
        message: `Unterminated quoted field starting on line ${quoteStartLine}.`,
      },
    };
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return {
    rows: rows.filter((candidate) => candidate.some((cell) => cell.trim().length > 0)),
    error: null,
  };
}

export function parseCsvRows(text: string, delimiter = ','): string[][] {
  const result = parseCsvRowsWithMeta(text, delimiter);
  if (result.error) {
    throw new Error(result.error.message);
  }
  return result.rows;
}

function isTruthyFlag(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized === 'true' ||
    normalized === '1' ||
    normalized === 'yes' ||
    normalized === 'y' ||
    normalized === 'si' ||
    normalized === 'sí' ||
    normalized === 'verdadero'
  );
}

export interface CsvHeaderInfo {
  headerRow: string[];
  canonicalColumns: string[];
  headerIndex: Map<string, number>;
  hasSpanishHeader: boolean;
  numericLocale: NumericLocale;
  missingRequired: string[];
}

export function normalizeCsvHeaderColumn(rawCol: string): {
  rawKey: string;
  canonical: string;
  isSpanishKey: boolean;
} {
  const rawKey = stripLeadingBom(rawCol).trim().toLowerCase();
  return {
    rawKey,
    canonical: COLUMN_ALIASES[rawKey] ?? rawKey,
    isSpanishKey: SPANISH_HEADER_KEYS.has(rawKey),
  };
}

export function analyzeCsvHeader(headerRow: string[], delimiter: ',' | ';' | '\t'): CsvHeaderInfo {
  const headerIndex = new Map<string, number>();
  const canonicalColumns: string[] = [];
  let hasSpanishHeader = false;
  headerRow.forEach((rawCol, idx) => {
    const { canonical, isSpanishKey } = normalizeCsvHeaderColumn(rawCol);
    if (isSpanishKey) {
      hasSpanishHeader = true;
    }
    canonicalColumns.push(canonical);
    if (!headerIndex.has(canonical)) {
      headerIndex.set(canonical, idx);
    }
  });
  const missingRequired = REQUIRED_COLUMNS.filter((required) => !headerIndex.has(required));
  const numericLocale: NumericLocale = delimiter === ';' || hasSpanishHeader ? 'es' : 'auto';
  return {
    headerRow,
    canonicalColumns,
    headerIndex,
    hasSpanishHeader,
    numericLocale,
    missingRequired,
  };
}

function escapeCsvCellForDelimiter(value: string, delimiter: ',' | ';' | '\t'): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\r') ||
    value.includes('\n')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function appendSampleBoqCsvRow(
  csvText: string,
  options: { jurisdiction?: 'EU' | 'US' } = {},
): { ok: true; csv: string; lineId: string } | { ok: false; error: string } {
  const prefix = options.jurisdiction === 'US' ? 'US' : 'BOQ';
  const cleaned = stripLeadingBom(csvText).trim();

  if (!cleaned) {
    const lineId = `${prefix}-501`;
    const header =
      'line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes';
    const row = [
      lineId,
      'Misc',
      'C-1.1',
      'Additional editable scope line',
      'unit',
      '1',
      '250.00',
      '325.00',
      '0',
      'false',
      'Added in offline editor',
    ].join(',');
    return { ok: true, csv: `${header}\n${row}`, lineId };
  }

  const delimiter = detectCsvDelimiter(cleaned);
  const parsedRows = parseCsvRowsWithMeta(cleaned, delimiter);
  if (parsedRows.error) {
    return {
      ok: false,
      error: `Fix CSV syntax errors before appending a row (${parsedRows.error.message}).`,
    };
  }

  const rows = parsedRows.rows;
  if (rows.length === 0) {
    return appendSampleBoqCsvRow('', options);
  }

  if (rows.length - 1 >= MAX_BOQ_ROWS) {
    return {
      ok: false,
      error: `BoQ schedule already has ${MAX_BOQ_ROWS} rows (maximum safe limit).`,
    };
  }

  const headerInfo = analyzeCsvHeader(rows[0] ?? [], delimiter);
  if (headerInfo.missingRequired.length > 0) {
    return {
      ok: false,
      error: `Fix missing required CSV column(s) (${headerInfo.missingRequired.join(', ')}) before appending a row.`,
    };
  }

  const existingIds = new Set<string>();
  const lineIdIdx = headerInfo.headerIndex.get('line_id');
  if (lineIdIdx !== undefined) {
    for (let r = 1; r < rows.length; r += 1) {
      const val = (rows[r]?.[lineIdIdx] ?? '').trim();
      if (val) {
        existingIds.add(val);
      }
    }
  }

  let nextNum = 500 + rows.length;
  let lineId = `${prefix}-${nextNum}`;
  while (existingIds.has(lineId)) {
    nextNum += 1;
    lineId = `${prefix}-${nextNum}`;
  }

  const useSpanishDecimals = headerInfo.numericLocale === 'es';
  const sampleValues: Record<string, string> = {
    line_id: lineId,
    category: 'Misc',
    clause_ref: 'C-1.1',
    description: 'Additional editable scope line',
    unit: 'unit',
    quantity: '1',
    unit_cost: useSpanishDecimals ? '250,00' : '250.00',
    unit_price: useSpanishDecimals ? '325,00' : '325.00',
    tax_percent: '0',
    shipping_flag: 'false',
    notes: 'Added in offline editor',
  };

  const newCells = headerInfo.canonicalColumns.map((canonical, idx) => {
    if (headerInfo.headerIndex.get(canonical) !== idx) {
      return '';
    }
    const rawVal = sampleValues[canonical] ?? '';
    return escapeCsvCellForDelimiter(rawVal, delimiter);
  });

  const lineEnding = csvText.includes('\r\n') ? '\r\n' : '\n';
  const baseBody = csvText.replace(/(?:\r?\n[ \t]*)+$/, '');
  return {
    ok: true,
    csv: `${baseBody}${lineEnding}${newCells.join(delimiter)}`,
    lineId,
  };
}

export function parseBoqCsv(csvText: string): {
  lines: BoqLineInput[];
  errors: CsvParseError[];
} {
  const errors: CsvParseError[] = [];
  const lines: BoqLineInput[] = [];
  const cleaned = stripLeadingBom(csvText).trim();

  if (!cleaned) {
    errors.push({ row: 1, column: 'header', message: 'BoQ CSV is empty.' });
    return { lines, errors };
  }

  const delimiter = detectCsvDelimiter(cleaned);
  const parsedRows = parseCsvRowsWithMeta(cleaned, delimiter);
  if (parsedRows.error) {
    errors.push(parsedRows.error);
    return { lines, errors };
  }
  const rows = parsedRows.rows;

  if (rows.length === 0) {
    errors.push({ row: 1, column: 'header', message: 'BoQ CSV is empty.' });
    return { lines, errors };
  }

  if (rows.length - 1 > MAX_BOQ_ROWS) {
    errors.push({
      row: MAX_BOQ_ROWS + 2,
      column: 'row_limit',
      message: `BoQ schedule exceeds maximum safe limit of ${MAX_BOQ_ROWS} rows.`,
    });
    return { lines, errors };
  }

  const headerRow = rows[0] ?? [];
  const headerInfo = analyzeCsvHeader(headerRow, delimiter);
  const { headerIndex, numericLocale } = headerInfo;

  for (const required of headerInfo.missingRequired) {
    errors.push({ row: 1, column: required, message: `Missing required CSV column "${required}".` });
  }
  if (errors.length > 0) {
    return { lines, errors };
  }

  if (rows.length === 1) {
    errors.push({
      row: 1,
      column: 'rows',
      message: 'BoQ CSV contains a header row with zero data rows.',
    });
    return { lines, errors };
  }

  const seenIds = new Set<string>();

  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r] ?? [];
    const rowNumber = r + 1;
    if (cells.length > headerRow.length && cells.slice(headerRow.length).some((c) => c.trim().length > 0)) {
      errors.push({
        row: rowNumber,
        column: 'columns',
        message: `Row has ${cells.length} columns; expected ${headerRow.length}.`,
      });
      continue;
    }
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
    const taxRaw = get('tax_percent') || '0';

    let qtyMilli = 0;
    let unitCostCents = 0;
    let unitPriceCents = 0;
    let taxBps = 0;

    try {
      qtyMilli = parseDecimalToMilli(quantityRaw, numericLocale);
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
      unitCostCents = parseDecimalToCents(unitCostRaw, numericLocale);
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
      unitPriceCents = parseDecimalToCents(unitPriceRaw, numericLocale);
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

    try {
      const baseCost = lineAmountCents(qtyMilli, unitCostCents, 1);
      const baseBid = lineAmountCents(qtyMilli, unitPriceCents, 1);
      const baseTax = applyBpsCents(baseBid, taxBps);
      if (!Number.isSafeInteger(baseCost) || !Number.isSafeInteger(baseBid + baseTax)) {
        throw new Error('Monetary value out of safe integer range.');
      }
    } catch (err) {
      errors.push({
        row: rowNumber,
        column: 'amount',
        message:
          err instanceof Error
            ? `Row "${lineId}" baseline amount overflow: ${err.message}`
            : `Row "${lineId}" baseline amount exceeds safe integer range.`,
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
