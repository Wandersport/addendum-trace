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

export function parseScaledDecimal(raw: string, decimals: number): bigint {
  const cleaned = raw.trim().replace(/,/g, '');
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

export function parseDecimalToCents(raw: string): number {
  const value = parseScaledDecimal(raw, 2);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max) {
    throw new Error(`Monetary value out of safe integer range: "${raw}"`);
  }
  return Number(value);
}

export function parseDecimalToMilli(raw: string): number {
  const value = parseScaledDecimal(raw, 3);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max) {
    throw new Error(`Quantity out of safe integer range: "${raw}"`);
  }
  return Number(value);
}

export function parsePercentToBps(raw: string): number {
  const stripped = raw.trim().replace(/%$/, '');
  const value = parseScaledDecimal(stripped, 2);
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
