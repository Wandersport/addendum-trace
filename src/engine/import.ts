import { MAX_BOQ_ROWS, parseBoqCsv } from './csv.ts';
import {
  applyBpsCents,
  formatQtyMilli,
  lineAmountCents,
  parseDecimalToCents,
  parseDecimalToMilli,
  parsePercentToBps,
  type NumericLocale,
} from './money.ts';
import type { BoqLineInput, CsvParseError, CurrencyCode, TenderDocumentInput } from './types.ts';

export const MAX_TEXT_UPLOAD_BYTES = 500_000;
export const MAX_SCHEDULE_UPLOAD_BYTES = 500_000;
export const MAX_TOTAL_IMPORT_BYTES = 1_500_000;

export const TEXT_UPLOAD_EXTENSIONS = ['.txt', '.md', '.text'] as const;
export const SCHEDULE_UPLOAD_EXTENSIONS = ['.csv', '.tsv', '.json', '.txt'] as const;

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const JSON_WRAPPER_KEYS = ['lines', 'items', 'boq', 'partidas', 'schedule'] as const;
const SPANISH_JSON_KEYS = new Set([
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

function looksLikeSpanishNumericString(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const s = value.trim();
  return (
    /^[+-]?[1-9]\d{0,2}(?:\.\d{3})+,\d+\s*(?:€|EUR)?$/i.test(s) ||
    /^[+-]?\d+,\d{1,2}\s*(?:€|EUR)?$/i.test(s) ||
    /^(?:€|EUR)\s*[+-]?[1-9]\d{0,2}(?:\.\d{3})+$/i.test(s) ||
    /^[+-]?[1-9]\d{0,2}(?:\.\d{3})+\s*(?:€|EUR)$/i.test(s)
  );
}

function findUnsafeJsonIssue(value: unknown, depth = 0): 'forbidden_key' | 'max_depth' | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (depth > 8) {
    return 'max_depth';
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const issue = findUnsafeJsonIssue(item, depth + 1);
      if (issue) {
        return issue;
      }
    }
    return null;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      return 'forbidden_key';
    }
    const issue = findUnsafeJsonIssue((value as Record<string, unknown>)[key], depth + 1);
    if (issue) {
      return issue;
    }
  }
  return null;
}

export function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function sanitizeUploadFilename(rawName: string): string {
  const leaf = rawName.split(/[/\\]/).pop() ?? 'upload.txt';
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned.slice(0, 120) || 'upload.txt';
}

export function validateUploadFile(
  file: { name: string; size: number },
  allowedExtensions: readonly string[],
  maxBytes: number,
  label: string,
): { ok: true; safeName: string } | { ok: false; error: string } {
  const safeName = sanitizeUploadFilename(file.name);
  const lower = safeName.toLowerCase();
  const extOk = allowedExtensions.some((ext) => lower.endsWith(ext));
  if (!extOk) {
    return {
      ok: false,
      error: `${label}: unsupported file type "${safeName}". Allowed: ${allowedExtensions.join(', ')}.`,
    };
  }
  if (!Number.isFinite(file.size) || file.size < 0) {
    return { ok: false, error: `${label}: unreadable file size for "${safeName}".` };
  }
  if (file.size === 0) {
    return { ok: false, error: `${label}: "${safeName}" is empty.` };
  }
  if (file.size > maxBytes) {
    const kb = Math.round(maxBytes / 1000);
    return {
      ok: false,
      error: `${label}: "${safeName}" (${Math.ceil(file.size / 1000)} KB) exceeds the ${kb} KB safety limit.`,
    };
  }
  return { ok: true, safeName };
}

function pickField(record: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(record, k) && record[k] !== undefined) {
      return record[k];
    }
  }
  const lowerMap = new Map<string, unknown>();
  for (const [key, val] of Object.entries(record)) {
    lowerMap.set(key.toLowerCase(), val);
  }
  for (const k of keys) {
    const hit = lowerMap.get(k.toLowerCase());
    if (hit !== undefined) {
      return hit;
    }
  }
  return undefined;
}

function asTrimmedString(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

function parseJsonBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value === 1;
  }
  const norm = asTrimmedString(value).toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes' || norm === 'y' || norm === 'si' || norm === 'sí' || norm === 'verdadero';
}

export function detectScheduleFormat(raw: string): 'csv' | 'json' {
  const trimmed = stripBom(raw).trimStart();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return 'json';
  }
  return 'csv';
}

export function parseBoqJson(jsonText: string): {
  lines: BoqLineInput[];
  errors: CsvParseError[];
} {
  const errors: CsvParseError[] = [];
  const lines: BoqLineInput[] = [];
  const cleaned = stripBom(jsonText).trim();

  if (!cleaned) {
    errors.push({ row: 1, column: 'json', message: 'Cost schedule JSON is empty.' });
    return { lines, errors };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    errors.push({
      row: 1,
      column: 'json',
      message: `Malformed JSON cost schedule: ${err instanceof Error ? err.message : 'syntax error'}.`,
    });
    return { lines, errors };
  }

  const unsafeIssue = findUnsafeJsonIssue(parsed);
  if (unsafeIssue === 'forbidden_key') {
    errors.push({
      row: 1,
      column: 'json',
      message: 'Unsafe object key rejected in JSON cost schedule.',
    });
    return { lines, errors };
  }
  if (unsafeIssue === 'max_depth') {
    errors.push({
      row: 1,
      column: 'json',
      message: 'JSON cost schedule exceeds maximum safe nesting depth.',
    });
    return { lines, errors };
  }

  let rawArray: unknown[] | null = null;
  let isSpanishWrapper = false;
  if (Array.isArray(parsed)) {
    rawArray = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    for (const key of JSON_WRAPPER_KEYS) {
      if (Array.isArray(obj[key])) {
        rawArray = obj[key] as unknown[];
        isSpanishWrapper = key === 'partidas';
        break;
      }
    }
  }

  if (!rawArray) {
    errors.push({
      row: 1,
      column: 'json',
      message: 'JSON cost schedule must be an array of line items or an object containing lines, items, boq, partidas, or schedule.',
    });
    return { lines, errors };
  }

  if (rawArray.length === 0) {
    errors.push({ row: 1, column: 'json', message: 'JSON cost schedule contains zero rows.' });
    return { lines, errors };
  }

  if (rawArray.length > MAX_BOQ_ROWS) {
    errors.push({
      row: MAX_BOQ_ROWS + 1,
      column: 'row_limit',
      message: `JSON cost schedule exceeds maximum safe limit of ${MAX_BOQ_ROWS} rows.`,
    });
    return { lines, errors };
  }

  const seenIds = new Set<string>();

  for (let i = 0; i < rawArray.length; i += 1) {
    const rowNumber = i + 1;
    const item = rawArray[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push({ row: rowNumber, column: 'row', message: 'Each JSON schedule entry must be an object.' });
      continue;
    }
    const rec = item as Record<string, unknown>;

    const lineId = asTrimmedString(pickField(rec, ['line_id', 'lineId', 'id', 'codigo', 'código', 'partida']));
    if (!lineId) {
      errors.push({ row: rowNumber, column: 'line_id', message: 'line_id cannot be blank.' });
      continue;
    }
    if (seenIds.has(lineId)) {
      errors.push({ row: rowNumber, column: 'line_id', message: `Duplicate line_id "${lineId}".` });
      continue;
    }
    seenIds.add(lineId);

    const description = asTrimmedString(pickField(rec, ['description', 'descripcion', 'descripción', 'concepto']));
    if (!description) {
      errors.push({ row: rowNumber, column: 'description', message: 'description cannot be blank.' });
      continue;
    }

    const quantityVal = pickField(rec, ['quantity', 'qty', 'cantidad']);
    const unitCostVal = pickField(rec, ['unit_cost', 'unitCost', 'coste_unitario', 'costo_unitario']);
    const unitPriceVal = pickField(rec, ['unit_price', 'unitPrice', 'precio_unitario']);
    const taxVal = pickField(rec, ['tax_percent', 'taxPercent', 'vat_percent', 'vatPercent', 'iva', 'iva_percent', 'tipo_iva']);

    const rowHasSpanishKey = Object.keys(rec).some((k) => SPANISH_JSON_KEYS.has(k.toLowerCase()));
    const rowHasSpanishValue =
      looksLikeSpanishNumericString(quantityVal) ||
      looksLikeSpanishNumericString(unitCostVal) ||
      looksLikeSpanishNumericString(unitPriceVal) ||
      looksLikeSpanishNumericString(taxVal);
    const rowLocale: NumericLocale = isSpanishWrapper || rowHasSpanishKey || rowHasSpanishValue ? 'es' : 'auto';

    if (quantityVal === undefined || quantityVal === null || (typeof quantityVal === 'string' && quantityVal.trim() === '')) {
      errors.push({ row: rowNumber, column: 'quantity', message: 'Missing required quantity.' });
      continue;
    }
    if (typeof quantityVal !== 'string' && (typeof quantityVal !== 'number' || !Number.isFinite(quantityVal))) {
      errors.push({ row: rowNumber, column: 'quantity', message: 'quantity must be a string or finite number.' });
      continue;
    }
    if (unitCostVal === undefined || unitCostVal === null || (typeof unitCostVal === 'string' && unitCostVal.trim() === '')) {
      errors.push({ row: rowNumber, column: 'unit_cost', message: 'Missing required unit_cost.' });
      continue;
    }
    if (typeof unitCostVal !== 'string' && (typeof unitCostVal !== 'number' || !Number.isFinite(unitCostVal))) {
      errors.push({ row: rowNumber, column: 'unit_cost', message: 'unit_cost must be a string or finite number.' });
      continue;
    }
    if (unitPriceVal === undefined || unitPriceVal === null || (typeof unitPriceVal === 'string' && unitPriceVal.trim() === '')) {
      errors.push({ row: rowNumber, column: 'unit_price', message: 'Missing required unit_price.' });
      continue;
    }
    if (typeof unitPriceVal !== 'string' && (typeof unitPriceVal !== 'number' || !Number.isFinite(unitPriceVal))) {
      errors.push({ row: rowNumber, column: 'unit_price', message: 'unit_price must be a string or finite number.' });
      continue;
    }

    let qtyMilli = 0;
    let unitCostCents = 0;
    let unitPriceCents = 0;
    let taxBps = 0;

    try {
      qtyMilli = parseDecimalToMilli(
        typeof quantityVal === 'number' ? String(quantityVal) : quantityVal.trim(),
        typeof quantityVal === 'number' ? 'auto' : rowLocale,
      );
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
      unitCostCents = parseDecimalToCents(
        typeof unitCostVal === 'number' ? String(unitCostVal) : unitCostVal.trim(),
        typeof unitCostVal === 'number' ? 'auto' : rowLocale,
      );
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
      unitPriceCents = parseDecimalToCents(
        typeof unitPriceVal === 'number' ? String(unitPriceVal) : unitPriceVal.trim(),
        typeof unitPriceVal === 'number' ? 'auto' : rowLocale,
      );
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

    let taxStr = '0';
    if (taxVal !== undefined && taxVal !== null) {
      if (typeof taxVal === 'string') {
        taxStr = taxVal.trim() === '' ? '0' : taxVal.trim();
      } else if (typeof taxVal === 'number' && Number.isFinite(taxVal)) {
        taxStr = String(taxVal);
      } else {
        errors.push({
          row: rowNumber,
          column: 'tax_percent',
          message: 'tax_percent must be a string or finite number.',
        });
        continue;
      }
    }
    try {
      taxBps = parsePercentToBps(taxStr);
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

    const category = asTrimmedString(pickField(rec, ['category', 'categoria', 'categoría'])) || 'General';
    const clauseRef = asTrimmedString(pickField(rec, ['clause_ref', 'clauseRef', 'clause', 'clausula', 'cláusula']));
    const unit = asTrimmedString(pickField(rec, ['unit', 'unidad', 'ud'])) || 'each';
    const shippingFlag = parseJsonBoolean(pickField(rec, ['shipping_flag', 'shippingFlag', 'transporte', 'envio', 'envío']));
    const notes = asTrimmedString(pickField(rec, ['notes', 'notas']));

    lines.push({
      lineId,
      category,
      clauseRef,
      description,
      unit,
      qtyMilli,
      unitCostCents,
      unitPriceCents,
      taxBps,
      shippingFlag,
      notes,
    });
  }

  return { lines, errors };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n;]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function linesToCanonicalCsv(lines: BoqLineInput[]): string {
  const header = 'line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes';
  const rows = lines.map((l) =>
    [
      l.lineId,
      l.category,
      l.clauseRef,
      l.description,
      l.unit,
      formatQtyMilli(l.qtyMilli).replace(/,/g, ''),
      (l.unitCostCents / 100).toFixed(2),
      (l.unitPriceCents / 100).toFixed(2),
      (l.taxBps / 100).toFixed(2).replace(/\.00$/, ''),
      l.shippingFlag ? 'true' : 'false',
      l.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );
  return [header, ...rows].join('\n');
}

export function parseBoqSchedule(raw: string): {
  lines: BoqLineInput[];
  errors: CsvParseError[];
  format: 'csv' | 'json';
} {
  const format = detectScheduleFormat(raw);
  if (format === 'json') {
    const res = parseBoqJson(raw);
    return { ...res, format };
  }
  const res = parseBoqCsv(raw);
  return { ...res, format };
}

export interface CustomStarterDraft {
  caseId: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: CurrencyCode;
  submissionWindow: string;
  scenarioSummary: string;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqCsv: string;
}

export function createCustomStarterDraft(): CustomStarterDraft {
  const today = new Date().toISOString().slice(0, 10);
  return {
    caseId: 'custom-upload',
    title: 'Custom Tender Analysis (Paste or Upload)',
    buyer: 'Paste or upload any contracting authority RFP',
    jurisdiction: 'EU',
    referenceCode: 'CUSTOM-2027-01',
    currency: 'EUR',
    submissionWindow: 'Local browser session only',
    scenarioSummary:
      'Paste or upload arbitrary baseline RFP text, one or more addendum files (.txt/.md), and a CSV (comma or semicolon) or JSON cost schedule. Supports plain prose, headings, bracketed clauses, Spanish decimal/currency formats, and BOM-prefixed files.',
    baseline: {
      id: 'custom-baseline',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Custom Baseline RFP',
      reference: 'RFP-CUSTOM-0',
      issuedDate: today,
      text: `Sección 1: Suministro principal
Luminaire LED 60W supply quantity 100, priced per unit for municipal plaza lighting.

Sección 2: Certificación y logística
Energy audit certification is optional for small contractors.
Delivery terms are DAP Municipal Warehouse.`,
    },
    addenda: [
      {
        id: 'custom-add-1',
        kind: 'addendum',
        addendumSeq: 1,
        title: 'Custom Addendum 1',
        reference: 'ADD-CUSTOM-1',
        issuedDate: today,
        text: `Sección 1: Suministro principal
Luminaire LED 60W supply quantity 100, priced per 10-unit box for municipal plaza lighting.

Sección 2: Certificación y logística
Energy audit certification is mandatory within 14 calendar days; include a fixed fee of €1.500,00.
Delivery terms are DDP Entrega en Obra with crane offload as directed.`,
      },
    ],
    boqCsv: `line_id;category;clause_ref;description;unit;quantity;unit_cost;unit_price;iva;shipping_flag;notes
CUST-101;Lighting;C-1.1;"Luminaire LED 60W plaza";unit;100;120,00;160,00;21;false;"Spanish semicolon CSV sample"
CUST-201;Compliance;C-2.1;"Energy audit certification";lot;1;0,00;0,00;21;false;"Optional in base RFP"
CUST-401;Logistics;C-4.1;"Municipal warehouse delivery";lot;1;1.200,00;1.550,00;21;true;"Freight target line"`,
  };
}
