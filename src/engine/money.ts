import type { CurrencyCode } from './types.ts';

export const MILLI_SCALE = 1000n;
export const BPS_SCALE = 10000n;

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
  return Number(value);
}

export function lineAmountCents(qtyMilli: number, unitAmountCents: number, multiplierFactor = 1): number {
  const multMilli = parseScaledDecimal(String(multiplierFactor), 3);
  const numerator = BigInt(qtyMilli) * BigInt(unitAmountCents) * multMilli;
  return Number(roundHalfUpDiv(numerator, MILLI_SCALE * MILLI_SCALE));
}

export function applyBpsCents(amountCents: number, bps: number): number {
  const numerator = BigInt(amountCents) * BigInt(bps);
  return Number(roundHalfUpDiv(numerator, BPS_SCALE));
}

export function computeMarginBps(bidExTaxCents: number, costCents: number): number {
  if (bidExTaxCents <= 0) {
    return 0;
  }
  const margin = BigInt(bidExTaxCents - costCents);
  return Number(roundHalfUpDiv(margin * BPS_SCALE, BigInt(bidExTaxCents)));
}

export function bidForTargetMarginCents(costCents: number, targetMarginBps: number): number {
  const clamped = Math.max(-5000, Math.min(9000, Math.round(targetMarginBps)));
  const denominator = BPS_SCALE - BigInt(clamped);
  return Number(roundHalfUpDiv(BigInt(costCents) * BPS_SCALE, denominator));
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

export function formatBps(bps: number, showPlus = false): string {
  const isNeg = bps < 0;
  const abs = Math.abs(Math.round(bps));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const sign = isNeg ? '-' : showPlus && abs > 0 ? '+' : '';
  return `${sign}${whole}.${String(frac).padStart(2, '0')}%`;
}
