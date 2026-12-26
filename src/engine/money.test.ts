import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyBpsCents,
  bidForTargetMarginCents,
  computeMarginBps,
  currencySymbol,
  formatBps,
  formatCents,
  formatQtyMilli,
  lineAmountCents,
  parseDecimalToCents,
  parseDecimalToMilli,
  parsePercentToBps,
  roundHalfUpDiv,
} from './money.ts';

describe('money integer arithmetic', () => {
  it('rounds half-up away from zero for positive and negative numerators', () => {
    assert.equal(roundHalfUpDiv(5n, 2n), 3n);
    assert.equal(roundHalfUpDiv(4n, 2n), 2n);
    assert.equal(roundHalfUpDiv(-5n, 2n), -3n);
    assert.equal(roundHalfUpDiv(5n, -2n), -3n);
    assert.equal(roundHalfUpDiv(-5n, -2n), 3n);
    assert.equal(roundHalfUpDiv(1n, 3n), 0n);
    assert.equal(roundHalfUpDiv(2n, 3n), 1n);
    assert.throws(() => roundHalfUpDiv(10n, 0n), /Division by zero/);
  });

  it('parses monetary decimals to exact integer cents with commas and rounding', () => {
    assert.equal(parseDecimalToCents('0'), 0);
    assert.equal(parseDecimalToCents('1,234.56'), 123456);
    assert.equal(parseDecimalToCents('19.9'), 1990);
    assert.equal(parseDecimalToCents('1.005'), 101);
    assert.equal(parseDecimalToCents('1.004'), 100);
    assert.equal(parseDecimalToCents('-2.345'), -235);
    assert.equal(parseDecimalToCents('+42.00'), 4200);
  });

  it('rejects malformed or out-of-range decimal values', () => {
    assert.throws(() => parseDecimalToCents(''), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('abc'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('1.2.3'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('99999999999999999.00'), /safe integer range/);
    assert.throws(() => parseDecimalToMilli('99999999999999999.000'), /safe integer range/);
  });

  it('parses quantities to exact milli-units and percents to basis points', () => {
    assert.equal(parseDecimalToMilli('400'), 400000);
    assert.equal(parseDecimalToMilli('1,000.125'), 1000125);
    assert.equal(parseDecimalToMilli('2.3455'), 2346);
    assert.equal(parsePercentToBps('21'), 2100);
    assert.equal(parsePercentToBps('8.5%'), 850);
    assert.equal(parsePercentToBps('12.345%'), 1235);
  });

  it('avoids IEEE 754 floating-point drift in line amount calculations', () => {
    assert.equal(lineAmountCents(3000, 1999, 1), 5997);
    assert.equal(lineAmountCents(1000, 10, 3), 30);
    assert.equal(lineAmountCents(400000, 1850, 50), 37000000);
    assert.equal(lineAmountCents(120000, 675, 100), 8100000);
    assert.equal(lineAmountCents(36000, 24500, 12), 10584000);
    assert.equal(lineAmountCents(1500, 333, 1), 500);
  });

  it('computes tax, gross margin bps, and target margin bids accurately', () => {
    assert.equal(applyBpsCents(10000, 2100), 2100);
    assert.equal(applyBpsCents(333, 850), 28);
    assert.equal(computeMarginBps(10000, 7500), 2500);
    assert.equal(computeMarginBps(7500, 10000), -3333);
    assert.equal(computeMarginBps(0, 500), 0);
    assert.equal(computeMarginBps(-100, 500), 0);

    const targetBid = bidForTargetMarginCents(7500, 2500);
    assert.equal(targetBid, 10000);
    assert.equal(computeMarginBps(targetBid, 7500), 2500);

    // Clamps extreme targets cleanly without division by zero.
    assert.equal(bidForTargetMarginCents(1000, 9999), 10000);
    assert.equal(bidForTargetMarginCents(1500, -9999), 1000);
  });

  it('formats cents, quantities, and basis points for EUR and USD', () => {
    assert.equal(currencySymbol('EUR'), '€');
    assert.equal(currencySymbol('USD'), '$');
    assert.equal(formatCents(12345678, 'EUR'), '€123,456.78');
    assert.equal(formatCents(500, 'USD', true), '+$5.00');
    assert.equal(formatCents(-500, 'EUR', true), '-€5.00');
    assert.equal(formatCents(0, 'USD', true), '$0.00');
    assert.equal(formatQtyMilli(1250000), '1,250');
    assert.equal(formatQtyMilli(1250500), '1,250.5');
    assert.equal(formatQtyMilli(-750), '-0.75');
    assert.equal(formatBps(2291), '22.91%');
    assert.equal(formatBps(-3333, true), '-33.33%');
    assert.equal(formatBps(150, true), '+1.50%');
  });
});
