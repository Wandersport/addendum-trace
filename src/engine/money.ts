import type { CurrencyCode, RationalFactor } from './types.ts';

export const MILLI_SCALE = 1000n;
export const BPS_SCALE = 10000n;
export const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function assertSafeBigInt(value: bigint, label = 'Monetary value'): number {
  if (value > MAX_SAFE_BIGINT || value < -MAX_SAFE_BIGINT) {
    throw new Error(`${label} out of safe integer range: ${value.toString()}`);
  }
  return Number(value);
}

export function isValidPositiveRatio(
  ratio: RationalFactor | null | undefined,
): ratio is RationalFactor {
  return Boolean(
    ratio &&
      typeof ratio.numerator === 'number' &&
      typeof ratio.denominator === 'number' &&
      Number.isSafeInteger(ratio.numerator) &&
      Number.isSafeInteger(ratio.denominator) &&
      ratio.numerator > 0 &&
      ratio.denominator > 0,
  );
}

export function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function reducePositiveRatio(numerator: bigint, denominator: bigint): RationalFactor | null {
  if (numerator <= 0n || denominator <= 0n) {
    return null;
  }
  const g = gcdBigInt(numerator, denominator);
  const num = numerator / g;
  const den = denominator / g;
  if (num > MAX_SAFE_BIGINT || den > MAX_SAFE_BIGINT) {
    return null;
  }
  return { numerator: Number(num), denominator: Number(den) };
}

function terminatingDecimalFromRatio(num: bigint, den: bigint, maxDigits = 4): string | null {
  if (den <= 0n) {
    return null;
  }
  let d = den;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos += 1;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives += 1;
  }
  if (d !== 1n) {
    return null;
  }
  const fracDigits = Math.max(twos, fives);
  if (fracDigits > maxDigits) {
    return null;
  }
  if (fracDigits === 0) {
    return (num / den).toString();
  }
  const scaled = (num * 10n ** BigInt(fracDigits)) / den;
  const intPart = scaled / 10n ** BigInt(fracDigits);
  const fracPart = (scaled % 10n ** BigInt(fracDigits))
    .toString()
    .padStart(fracDigits, '0')
    .replace(/0+$/, '');
  return fracPart ? `${intPart.toString()}.${fracPart}` : intPart.toString();
}

export function formatMultiplierLabel(
  ratio: RationalFactor | null | undefined,
  fallbackFactor: number,
): string {
  if (isValidPositiveRatio(ratio)) {
    const g = gcdBigInt(BigInt(ratio.numerator), BigInt(ratio.denominator));
    const num = BigInt(ratio.numerator) / g;
    const den = BigInt(ratio.denominator) / g;
    if (den === 1n) {
      return num.toString();
    }
    const exactDec = terminatingDecimalFromRatio(num, den, 4);
    if (exactDec !== null) {
      return exactDec;
    }
    return `${num.toString()}/${den.toString()}`;
  }
  if (typeof fallbackFactor === 'number' && Number.isFinite(fallbackFactor)) {
    return String(fallbackFactor);
  }
  return '0';
}

function numberToExactRational(value: number): { num: bigint; den: bigint } {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid multiplier value: "${String(value)}"`);
  }
  const s = String(value).trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!match) {
    throw new Error(`Invalid multiplier value: "${String(value)}"`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2] ?? '0';
  const frac = match[3] ?? '';
  const exp = match[4] ? Number(match[4]) : 0;
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 400) {
    throw new Error(`Multiplier out of safe range: "${String(value)}"`);
  }
  const digits = BigInt(`${whole}${frac}`);
  const netExp = exp - frac.length;
  if (netExp >= 0) {
    return { num: sign * digits * 10n ** BigInt(netExp), den: 1n };
  }
  return { num: sign * digits, den: 10n ** BigInt(-netExp) };
}

export function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error('Division by zero in deterministic integer math');
  }
  let n = numerator;
  let d = denominator;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const negative = n < 0n;
  const absN = negative ? -n : n;
  const q = absN / d;
  const rem = absN % d;
  const rounded = rem * 2n >= d ? q + 1n : q;
  return negative ? -rounded : rounded;
}

export type NumericLocale = 'auto' | 'es' | 'en';

function normalizeNumericText(
  raw: string,
  allowCurrency: boolean,
  locale: NumericLocale = 'auto',
): string {
  let s = raw.replace(/\uFEFF/g, '').trim();
  if (!s) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }

  let sign = '';
  if (s.startsWith('+') || s.startsWith('-')) {
    sign = s[0]!;
    s = s.slice(1).trim();
  }

  let hasEuroCurrency = false;
  if (allowCurrency) {
    const leadMatch = /^(?:€|\$|EUR\b|USD\b)\s*/i.exec(s);
    const trailMatch = /\s*(?:€|\$|EUR|USD)$/i.exec(s);
    if (leadMatch && trailMatch) {
      throw new Error(`Invalid decimal value: "${raw}"`);
    }
    if (leadMatch) {
      hasEuroCurrency = /(?:€|EUR)$/i.test(leadMatch[0].trim());
      s = s.slice(leadMatch[0].length).trim();
    } else if (trailMatch) {
      hasEuroCurrency = /(?:€|EUR)$/i.test(trailMatch[0].trim());
      s = s.slice(0, s.length - trailMatch[0].length).trim();
    }
    if (!sign && (s.startsWith('+') || s.startsWith('-'))) {
      sign = s[0]!;
      s = s.slice(1).trim();
    }
  }

  if (!s) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }

  // Collapse verified space or non-breaking space thousands grouping (e.g. "1 234,56").
  if (/[ \u00a0]/.test(s)) {
    if (!/^[1-9]\d{0,2}(?:[ \u00a0]\d{3})+(?:[.,]\d+)?$/.test(s)) {
      throw new Error(`Invalid decimal value: "${raw}"`);
    }
    s = s.replace(/[ \u00a0]/g, '');
  }

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Spanish / European format: 1.234,56
      if (!/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(s)) {
        throw new Error(`Invalid decimal value: "${raw}"`);
      }
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // Anglo / US format: 1,234.56
      if (!/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(s)) {
        throw new Error(`Invalid decimal value: "${raw}"`);
      }
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaParts = s.split(',');
    if (commaParts.length === 2) {
      const whole = commaParts[0] ?? '';
      const frac = commaParts[1] ?? '';
      if (!/^\d+$/.test(whole) || !/^\d+$/.test(frac)) {
        throw new Error(`Invalid decimal value: "${raw}"`);
      }
      if (locale === 'es') {
        s = `${whole}.${frac}`;
      } else if (frac.length === 3 && /^[1-9]\d{0,2}$/.test(whole)) {
        // Single comma: treat as Anglo thousands when 3 trailing digits follow a 1-3 digit non-zero-padded prefix (e.g. "1,200").
        s = `${whole}${frac}`;
      } else {
        s = `${whole}.${frac}`;
      }
    } else if (locale !== 'es' && /^[1-9]\d{0,2}(?:,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, '');
    } else {
      throw new Error(`Invalid decimal value: "${raw}"`);
    }
  } else if (hasDot) {
    const dotParts = s.split('.');
    if (dotParts.length > 2) {
      // Multi-dot Spanish/EU thousands grouping: 1.234.567
      if (!/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(s)) {
        throw new Error(`Invalid decimal value: "${raw}"`);
      }
      s = s.replace(/\./g, '');
    } else if ((locale === 'es' || hasEuroCurrency) && /^[1-9]\d{0,2}\.\d{3}$/.test(s)) {
      // Single-dot Spanish/EU thousands integer (e.g. "4.800 €" or "1.200" in Spanish CSV).
      s = s.replace('.', '');
    }
  }

  const normalized = `${sign}${s}`;
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }
  return normalized;
}

export function parseScaledDecimal(
  raw: string,
  decimals: number,
  allowCurrency = false,
  locale: NumericLocale = 'auto',
): bigint {
  const cleaned = normalizeNumericText(raw, allowCurrency, locale);
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2] ?? '0';
  const fracRaw = match[3] ?? '';
  const scale = 10n ** BigInt(decimals);

  if (fracRaw.length <= decimals) {
    const paddedFrac = fracRaw.padEnd(decimals, '0');
    return sign * (BigInt(whole) * scale + BigInt(paddedFrac || '0'));
  }

  const kept = fracRaw.slice(0, decimals);
  const nextDigit = Number(fracRaw[decimals] ?? '0');
  let result = BigInt(whole) * scale + BigInt(kept || '0');
  if (nextDigit >= 5) {
    result += 1n;
  }
  return sign * result;
}

export function parseDecimalToCents(raw: string, locale: NumericLocale = 'auto'): number {
  const value = parseScaledDecimal(raw, 2, true, locale);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max) {
    throw new Error(`Monetary value out of safe integer range: "${raw}"`);
  }
  return Number(value);
}

export function parseDecimalToMilli(raw: string, locale: NumericLocale = 'auto'): number {
  const value = parseScaledDecimal(raw, 3, false, locale);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max) {
    throw new Error(`Quantity out of safe integer range: "${raw}"`);
  }
  return Number(value);
}

export function parsePercentToBps(raw: string): number {
  const stripped = raw.replace(/\uFEFF/g, '').trim().replace(/\s*%$/, '');
  if (stripped.split(',').length > 2 || stripped.split('.').length > 2) {
    throw new Error(`Invalid decimal value: "${raw}"`);
  }
  // Percentages never use thousands grouping on a single comma (e.g. "1,250%" is 1.25%, not 1250%).
  const value = parseScaledDecimal(stripped, 2, false, stripped.includes('.') ? 'auto' : 'es');
  return assertSafeBigInt(value, 'Percentage');
}

export function lineAmountCentsByRatioBigInt(
  qtyMilli: number,
  unitAmountCents: number,
  ratio: RationalFactor,
): bigint {
  if (!Number.isSafeInteger(qtyMilli) || !Number.isSafeInteger(unitAmountCents)) {
    throw new Error('Monetary value out of safe integer range for line calculation.');
  }
  if (!isValidPositiveRatio(ratio)) {
    throw new Error('Invalid rational multiplier for line calculation.');
  }
  const numerator = BigInt(qtyMilli) * BigInt(unitAmountCents) * BigInt(ratio.numerator);
  const denominator = MILLI_SCALE * BigInt(ratio.denominator);
  return roundHalfUpDiv(numerator, denominator);
}

export function lineAmountCentsByRatio(
  qtyMilli: number,
  unitAmountCents: number,
  ratio: RationalFactor,
): number {
  return assertSafeBigInt(lineAmountCentsByRatioBigInt(qtyMilli, unitAmountCents, ratio));
}

export function lineAmountCentsBigInt(
  qtyMilli: number,
  unitAmountCents: number,
  multiplierFactor = 1,
): bigint {
  if (!Number.isSafeInteger(qtyMilli) || !Number.isSafeInteger(unitAmountCents)) {
    throw new Error('Monetary value out of safe integer range for line calculation.');
  }
  const { num, den } = numberToExactRational(multiplierFactor);
  const numerator = BigInt(qtyMilli) * BigInt(unitAmountCents) * num;
  return roundHalfUpDiv(numerator, MILLI_SCALE * den);
}

export function lineAmountCents(qtyMilli: number, unitAmountCents: number, multiplierFactor = 1): number {
  return assertSafeBigInt(lineAmountCentsBigInt(qtyMilli, unitAmountCents, multiplierFactor));
}

export function applyBpsCentsBigInt(amountCents: bigint, bps: number): bigint {
  if (!Number.isSafeInteger(bps)) {
    throw new Error('Basis points out of safe integer range.');
  }
  return roundHalfUpDiv(amountCents * BigInt(bps), BPS_SCALE);
}

export function applyBpsCents(amountCents: number, bps: number): number {
  if (!Number.isSafeInteger(amountCents)) {
    throw new Error('Monetary value out of safe integer range.');
  }
  return assertSafeBigInt(applyBpsCentsBigInt(BigInt(amountCents), bps));
}

export function computeMarginBpsBigInt(bidExTaxCents: bigint, costCents: bigint): bigint {
  if (bidExTaxCents <= 0n) {
    return 0n;
  }
  const margin = bidExTaxCents - costCents;
  return roundHalfUpDiv(margin * BPS_SCALE, bidExTaxCents);
}

export function computeMarginBps(bidExTaxCents: number, costCents: number): number {
  if (!Number.isSafeInteger(bidExTaxCents) || !Number.isSafeInteger(costCents)) {
    throw new Error('Monetary value out of safe integer range.');
  }
  if (bidExTaxCents <= 0) {
    return 0;
  }
  return assertSafeBigInt(
    computeMarginBpsBigInt(BigInt(bidExTaxCents), BigInt(costCents)),
    'Margin bps',
  );
}

export function bidForTargetMarginCentsBigInt(costCents: bigint, targetMarginBps: number): bigint {
  const clamped = Math.max(-5000, Math.min(9000, Math.round(targetMarginBps)));
  const denominator = BPS_SCALE - BigInt(clamped);
  return roundHalfUpDiv(costCents * BPS_SCALE, denominator);
}

export function bidForTargetMarginCents(costCents: number, targetMarginBps: number): number {
  if (!Number.isSafeInteger(costCents)) {
    throw new Error('Monetary value out of safe integer range.');
  }
  return assertSafeBigInt(bidForTargetMarginCentsBigInt(BigInt(costCents), targetMarginBps));
}

export function currencySymbol(currency: CurrencyCode): string {
  return currency === 'EUR' ? '€' : '$';
}

function groupDigits(intStr: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatCents(cents: number, currency: CurrencyCode, showPlus = false): string {
  const isNeg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const major = Math.floor(abs / 100);
  const minor = abs % 100;
  const sign = isNeg ? '-' : showPlus && abs > 0 ? '+' : '';
  return `${sign}${currencySymbol(currency)}${groupDigits(String(major))}.${String(minor).padStart(2, '0')}`;
}

export function formatQtyMilli(qtyMilli: number): string {
  const abs = Math.abs(Math.trunc(qtyMilli));
  const sign = qtyMilli < 0 ? '-' : '';
  const whole = Math.floor(abs / 1000);
  const frac = abs % 1000;
  if (frac === 0) {
    return `${sign}${groupDigits(String(whole))}`;
  }
  const trimmed = String(frac).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${groupDigits(String(whole))}.${trimmed}`;
}

export type MarginDisplayStatus = 'defined' | 'unpriced_loss' | 'zero_value';

export function computeMarginStatus(
  bidExTaxCents: number | bigint,
  costCents: number | bigint,
): MarginDisplayStatus {
  const bid = typeof bidExTaxCents === 'bigint' ? bidExTaxCents : BigInt(Math.trunc(bidExTaxCents));
  const cost = typeof costCents === 'bigint' ? costCents : BigInt(Math.trunc(costCents));
  if (bid <= 0n) {
    return cost > 0n ? 'unpriced_loss' : 'zero_value';
  }
  return 'defined';
}

export function formatMarginLabel(
  marginBps: number,
  bidExTaxCents: number,
  costCents: number,
  showPlus = false,
): { text: string; status: MarginDisplayStatus; isLoss: boolean } {
  const status = computeMarginStatus(bidExTaxCents, costCents);
  if (status === 'unpriced_loss') {
    return { text: 'Loss (N/A)', status, isLoss: true };
  }
  if (status === 'zero_value') {
    return { text: 'N/A', status, isLoss: false };
  }
  return {
    text: formatBps(marginBps, showPlus),
    status,
    isLoss: marginBps < 0,
  };
}

export function formatBps(bps: number, showPlus = false): string {
  const isNeg = bps < 0;
  const abs = Math.abs(Math.round(bps));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const sign = isNeg ? '-' : showPlus && abs > 0 ? '+' : '';
  return `${sign}${whole}.${String(frac).padStart(2, '0')}%`;
}
