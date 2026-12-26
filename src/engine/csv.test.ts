import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseBoqCsv, parseCsvRows } from './csv.ts';

describe('BoQ CSV parser', () => {
  it('handles quoted commas, escaped quotes, CRLF line endings, and blank lines', () => {
    const raw =
      'a,b,c\r\n"one, two","say ""hi""",three\r\n\r\n   ,   \r\nfour,five,six\r\n';
    assert.deepEqual(parseCsvRows(raw), [
      ['a', 'b', 'c'],
      ['one, two', 'say "hi"', 'three'],
      ['four', 'five', 'six'],
    ]);
  });

  it('parses valid rows supporting both tax_percent and vat_percent aliases', () => {
    const csv = `line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,vat_percent,shipping_flag,notes
L-1,Electrical,C-1.1,"Cable, armored 3x185mm2",meter,400,18.50,24.00,21,true,"Primary"
L-2,Logistics,C-4.1,"Port offload",lot,1.5,1000.00,1250.00,0,no,"Done"`;
    const parsed = parseBoqCsv(csv);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.lines[0]?.qtyMilli, 400000);
    assert.equal(parsed.lines[0]?.unitCostCents, 1850);
    assert.equal(parsed.lines[0]?.unitPriceCents, 2400);
    assert.equal(parsed.lines[0]?.taxBps, 2100);
    assert.equal(parsed.lines[0]?.shippingFlag, true);
    assert.equal(parsed.lines[1]?.qtyMilli, 1500);
    assert.equal(parsed.lines[1]?.shippingFlag, false);
  });

  it('reports empty CSV and missing required columns', () => {
    const empty = parseBoqCsv('   \n  ');
    assert.equal(empty.lines.length, 0);
    assert.equal(empty.errors[0]?.column, 'header');

    const missing = parseBoqCsv('line_id,description\nL-1,Test');
    assert.equal(missing.lines.length, 0);
    const cols = missing.errors.map((e) => e.column);
    assert.ok(cols.includes('clause_ref'));
    assert.ok(cols.includes('unit_cost'));
    assert.ok(cols.includes('unit_price'));
  });

  it('rejects duplicate line_id, blank description, negative values, and out-of-range tax', () => {
    const csv = `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Valid,unit,1,10.00,12.00,10
L-1,C-1.1,Duplicate,unit,1,10.00,12.00,10
L-2,C-1.1,,unit,1,10.00,12.00,10
L-3,C-1.1,NegQty,unit,-1,10.00,12.00,10
L-4,C-1.1,NegCost,unit,1,-5.00,12.00,10
L-5,C-1.1,NegPrice,unit,1,5.00,-12.00,10
L-6,C-1.1,BadTax,unit,1,5.00,12.00,75`;
    const parsed = parseBoqCsv(csv);
    assert.equal(parsed.lines.length, 1);
    assert.equal(parsed.lines[0]?.lineId, 'L-1');
    assert.equal(parsed.errors.length, 6);
    assert.match(parsed.errors[0]?.message ?? '', /Duplicate/);
    assert.equal(parsed.errors[1]?.column, 'description');
    assert.equal(parsed.errors[2]?.column, 'quantity');
    assert.equal(parsed.errors[3]?.column, 'unit_cost');
    assert.equal(parsed.errors[4]?.column, 'unit_price');
    assert.equal(parsed.errors[5]?.column, 'tax_percent');
  });
});
