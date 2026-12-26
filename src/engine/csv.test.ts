import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appendSampleBoqCsvRow, parseBoqCsv, parseCsvRows } from './csv.ts';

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

  it('appends valid rows for 7-column, reordered, Spanish comma/semicolon, TSV, header-only, and empty CSVs', () => {
    // 7-column minimal schedule
    const min7 = [
      'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price',
      'MIN-1,C-1.1,Minimal cable,meter,10,50.00,70.00',
    ].join('\n');
    const r7 = appendSampleBoqCsvRow(min7, { jurisdiction: 'EU' });
    assert.equal(r7.ok, true);
    if (r7.ok) {
      const p7 = parseBoqCsv(r7.csv);
      assert.equal(p7.errors.length, 0);
      assert.equal(p7.lines.length, 2);
      assert.equal(p7.lines[1]?.lineId, 'BOQ-502');
      assert.equal(p7.lines[1]?.unitCostCents, 25000);
      assert.equal(p7.lines[1]?.unitPriceCents, 32500);
      assert.equal(p7.lines[1]?.qtyMilli, 1000);
    }

    // Reordered headers with extra custom column
    const reordered = [
      'unit_price,description,line_id,custom_code,unit_cost,quantity,clause_ref,unit',
      '120.00,Pump,P-1,SKU-9,90.00,2,C-1.1,unit',
    ].join('\n');
    const rReord = appendSampleBoqCsvRow(reordered, { jurisdiction: 'US' });
    assert.equal(rReord.ok, true);
    if (rReord.ok) {
      const pReord = parseBoqCsv(rReord.csv);
      assert.equal(pReord.errors.length, 0);
      assert.equal(pReord.lines.length, 2);
      assert.equal(pReord.lines[1]?.lineId, 'US-502');
      assert.equal(pReord.lines[1]?.clauseRef, 'C-1.1');
      assert.equal(pReord.lines[1]?.description, 'Additional editable scope line');
      assert.equal(pReord.lines[1]?.unitCostCents, 25000);
      assert.equal(pReord.lines[1]?.unitPriceCents, 32500);
    }

    // Spanish semicolon CSV with 8 Spanish columns
    const esSemi = [
      'codigo;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva',
      'ES-1;C-1.1;Luminaria LED;ud;1,500;120,00;160,00;21',
    ].join('\n');
    const rSemi = appendSampleBoqCsvRow(esSemi);
    assert.equal(rSemi.ok, true);
    if (rSemi.ok) {
      assert.match(rSemi.csv, /;250,00;325,00;0$/);
      const pSemi = parseBoqCsv(rSemi.csv);
      assert.equal(pSemi.errors.length, 0);
      assert.equal(pSemi.lines.length, 2);
      assert.equal(pSemi.lines[1]?.unitCostCents, 25000);
      assert.equal(pSemi.lines[1]?.unitPriceCents, 32500);
    }

    // Spanish comma CSV with accented headers (must quote decimal commas)
    const esComma = [
      'código,cláusula,descripción,unidad,cantidad,coste_unitario,precio_unitario,iva',
      'ES-2,C-1.1,Luminaria LED,ud,"1,500","120,00","160,00",21',
    ].join('\n');
    const rEsComma = appendSampleBoqCsvRow(esComma);
    assert.equal(rEsComma.ok, true);
    if (rEsComma.ok) {
      assert.match(rEsComma.csv, /,"250,00","325,00",0$/);
      const pEsComma = parseBoqCsv(rEsComma.csv);
      assert.equal(pEsComma.errors.length, 0);
      assert.equal(pEsComma.lines.length, 2);
      assert.equal(pEsComma.lines[1]?.unitCostCents, 25000);
      assert.equal(pEsComma.lines[1]?.unitPriceCents, 32500);
    }

    // TSV schedule
    const tsv = [
      'line_id\tclause_ref\tdescription\tunit\tquantity\tunit_cost\tunit_price',
      'T-1\tC-1.1\tSensor\tunit\t5\t10.00\t15.00',
    ].join('\n');
    const rTsv = appendSampleBoqCsvRow(tsv);
    assert.equal(rTsv.ok, true);
    if (rTsv.ok) {
      const pTsv = parseBoqCsv(rTsv.csv);
      assert.equal(pTsv.errors.length, 0);
      assert.equal(pTsv.lines.length, 2);
      assert.equal(pTsv.lines[1]?.unitCostCents, 25000);
    }

    // Header-only CSV and empty CSV
    const headerOnly = 'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price\n';
    const rHeaderOnly = appendSampleBoqCsvRow(headerOnly);
    assert.equal(rHeaderOnly.ok, true);
    if (rHeaderOnly.ok) {
      const pHeaderOnly = parseBoqCsv(rHeaderOnly.csv);
      assert.equal(pHeaderOnly.errors.length, 0);
      assert.equal(pHeaderOnly.lines.length, 1);
    }

    const rEmpty = appendSampleBoqCsvRow('   ');
    assert.equal(rEmpty.ok, true);
    if (rEmpty.ok) {
      const pEmpty = parseBoqCsv(rEmpty.csv);
      assert.equal(pEmpty.errors.length, 0);
      assert.equal(pEmpty.lines.length, 1);
      assert.equal(pEmpty.lines[0]?.lineId, 'BOQ-501');
    }

    // Avoids colliding line_id
    const collision = [
      'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price',
      'BOQ-502,C-1.1,Existing row,unit,1,10.00,12.00',
    ].join('\n');
    const rColl = appendSampleBoqCsvRow(collision);
    assert.equal(rColl.ok, true);
    if (rColl.ok) {
      assert.equal(rColl.lineId, 'BOQ-503');
      const pColl = parseBoqCsv(rColl.csv);
      assert.equal(pColl.errors.length, 0);
      assert.equal(pColl.lines.length, 2);
    }

    // Refuses broken quoting or missing required columns
    const badQuote = 'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price\nL-1,C-1.1,"open';
    const rBadQuote = appendSampleBoqCsvRow(badQuote);
    assert.equal(rBadQuote.ok, false);

    const missingCol = 'line_id,description\nL-1,Only two columns';
    const rMissing = appendSampleBoqCsvRow(missingCol);
    assert.equal(rMissing.ok, false);
  });
});
