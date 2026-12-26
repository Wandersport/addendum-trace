import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import { detectCsvDelimiter, parseBoqCsv, parseCsvRows } from './csv.ts';
import { extractExplicitFeeCents, extractQuantityValue } from './diff.ts';
import {
  buildBidRevisionBriefPayload,
  renderBidRevisionBriefHtml,
  type BidRevisionBriefPayload,
} from './export.ts';
import { parseBoqJson } from './import.ts';
import { parseDecimalToCents, parseDecimalToMilli, parsePercentToBps } from './money.ts';
import { indexDocument } from './parser.ts';
import { traceTender } from './tracer.ts';

describe('F1 adversarial regressions: Spanish numerics, fees, and quantities', () => {
  it('parses leading and trailing European currency thousands without 1000x understatement', () => {
    assert.equal(parseDecimalToCents('4.800 €'), 480000);
    assert.equal(parseDecimalToCents('€4.800'), 480000);
    assert.equal(parseDecimalToCents('1.200 EUR'), 120000);
    assert.equal(parseDecimalToCents('EUR 1.200'), 120000);
    assert.equal(parseDecimalToCents('€4.50'), 450);
    assert.equal(parseDecimalToCents('1.200', 'es'), 120000);
    assert.equal(parseDecimalToCents('1.200', 'en'), 120);
    assert.equal(parseDecimalToCents('1,250', 'en'), 125000);
    assert.equal(parseDecimalToMilli('1,250', 'es'), 1250);
    assert.equal(parseDecimalToMilli('1,250', 'auto'), 1250000);
  });

  it('parses single-comma percentages as decimals and rejects malformed leading-zero thousands', () => {
    assert.equal(parsePercentToBps('1,250%'), 125);
    assert.equal(parsePercentToBps('1.250%'), 125);
    assert.equal(parsePercentToBps('21,5%'), 2150);
    assert.throws(() => parsePercentToBps('1,250,000%'), /Invalid decimal/);

    assert.throws(() => parseDecimalToCents('0.000,50'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('0,123.45'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('0,123,456'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('0.123.456'), /Invalid decimal/);
    assert.equal(parseDecimalToMilli('001,250'), 1250);
    assert.equal(parseDecimalToCents('001,250'), 125);
  });

  it('parses Spanish semicolon CSVs, Spanish-header comma CSVs, and Spanish JSON strings locale-awarely', () => {
    const esSemicolon = [
      'line_id;clause_ref;description;unit;quantity;unit_cost;unit_price;tax_percent',
      'ES-1;C-1.1;Arido fino;t;1,250;1.200;1.500;1,250%',
    ].join('\n');
    const rSemi = parseBoqCsv(esSemicolon);
    assert.equal(rSemi.errors.length, 0);
    assert.equal(rSemi.lines[0]?.qtyMilli, 1250);
    assert.equal(rSemi.lines[0]?.unitCostCents, 120000);
    assert.equal(rSemi.lines[0]?.unitPriceCents, 150000);
    assert.equal(rSemi.lines[0]?.taxBps, 125);

    const esComma = [
      'codigo,clausula,descripcion,unidad,cantidad,coste_unitario,precio_unitario,iva',
      'ES-2,C-1.1,Arido fino,t,"1,250",1.200,1.500,"1,250%"',
    ].join('\n');
    const rComma = parseBoqCsv(esComma);
    assert.equal(rComma.errors.length, 0);
    assert.equal(rComma.lines[0]?.qtyMilli, 1250);
    assert.equal(rComma.lines[0]?.unitCostCents, 120000);
    assert.equal(rComma.lines[0]?.taxBps, 125);

    const esJson = JSON.stringify({
      partidas: [
        {
          codigo: 'J-ES-1',
          clausula: 'C-1.1',
          descripcion: 'Arena lavada',
          unidad: 't',
          cantidad: '1,250',
          coste_unitario: '1.200',
          precio_unitario: '1.500',
          iva: '1,250%',
        },
        {
          codigo: 'J-ES-2',
          clausula: 'C-1.2',
          descripcion: 'Aditivo liquido',
          unidad: 'l',
          cantidad: 1.255,
          coste_unitario: 12.5,
          precio_unitario: 18,
          iva: 21,
        },
      ],
    });
    const rJson = parseBoqJson(esJson);
    assert.equal(rJson.errors.length, 0);
    assert.equal(rJson.lines[0]?.qtyMilli, 1250);
    assert.equal(rJson.lines[0]?.unitCostCents, 120000);
    assert.equal(rJson.lines[0]?.unitPriceCents, 150000);
    assert.equal(rJson.lines[0]?.taxBps, 125);
    // Raw JS numbers must not be misinterpreted as Spanish thousands.
    assert.equal(rJson.lines[1]?.qtyMilli, 1255);
    assert.equal(rJson.lines[1]?.unitCostCents, 1250);

    // English-keyed row with Anglo mixed currency must stay Anglo for quantity "1,250".
    const enMixedJson = JSON.stringify([
      {
        line_id: 'EN-1',
        clause_ref: 'C-1.1',
        description: 'Valve',
        unit: 'unit',
        quantity: '1,250',
        unit_cost: '€3,500.00',
        unit_price: '$4,200.00',
        tax_percent: '10',
      },
    ]);
    const rEn = parseBoqJson(enMixedJson);
    assert.equal(rEn.errors.length, 0);
    assert.equal(rEn.lines[0]?.qtyMilli, 1250000);
    assert.equal(rEn.lines[0]?.unitCostCents, 350000);
  });

  it('extracts thousands-only explicit fees without truncation and blocks invalid suffixes', () => {
    assert.equal(extractExplicitFeeCents('incluir cuota fija de €4.800.'), 480000);
    assert.equal(extractExplicitFeeCents('fixed fee of $4,200.'), 420000);
    assert.equal(extractExplicitFeeCents('incluir cuota fija de 4.800 €'), 480000);
    assert.equal(extractExplicitFeeCents('fixed fee of 4,200 USD'), 420000);
    assert.equal(extractExplicitFeeCents('incluir 4.800,00 € de cuota fija'), 480000);
    assert.equal(extractExplicitFeeCents('include 3,500.00 EUR fixed fee'), 350000);
    assert.equal(extractExplicitFeeCents('fixed fee of 4.800 EUR'), 480000);
    assert.equal(extractExplicitFeeCents('fixed fee of €4.800,50.'), 480050);
    assert.equal(extractExplicitFeeCents('fixed fee of €4.800,500.'), null);
    assert.equal(extractExplicitFeeCents('incluir cuota fija de €0.000,50.'), null);
    assert.equal(extractExplicitFeeCents('incluir cuota fija de €001,250.'), null);
    assert.equal(extractExplicitFeeCents('sin cuota fija de 4.800 €'), null);
  });

  it('never parses currency amounts as quantities and uses Spanish decimal quantities', () => {
    assert.equal(extractQuantityValue('incluir 4.800,00 € de cuota fija'), null);
    assert.equal(extractQuantityValue('include 3,500.00 EUR fixed fee'), null);
    assert.equal(extractQuantityValue('incluir 4.800 €'), null);
    assert.equal(extractQuantityValue('provide 4,200 USD'), null);
    assert.equal(extractQuantityValue('cantidad 1,250 kg'), null);
    assert.deepEqual(extractQuantityValue('cantidad 1,250'), {
      raw: '1.25',
      qtyMilli: 1250,
      unitHint: '',
    });
    assert.deepEqual(extractQuantityValue('cantidad 1,250 unidades'), {
      raw: '1.25',
      qtyMilli: 1250,
      unitHint: 'unidades',
    });
    assert.deepEqual(extractQuantityValue('supply 1,250 meters'), {
      raw: '1250',
      qtyMilli: 1250000,
      unitHint: 'meters',
    });
    assert.deepEqual(extractQuantityValue('supply 1,250.50 meters'), {
      raw: '1250.5',
      qtyMilli: 1250500,
      unitHint: 'meters',
    });
  });
});

describe('F2 adversarial regressions: headings, global alignment, tokens, and chaining', () => {
  it('keeps numbered prose clauses instead of swallowing them as headings', () => {
    const doc = indexDocument({
      id: 'prose-clauses',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Prose Clauses',
      reference: 'PC-1',
      issuedDate: '2027-02-01',
      text: [
        'Section 1: Core Scope',
        'Clause 1.1: Supply 100 LED luminaires, priced per unit.',
        '',
        'Clause 1.2: Supply 100 LED luminaires',
        '',
        'Cláusula 2.1: La auditoría ISO 50001 es obligatoria.',
        '',
        'Article 4: Delivery terms are DDP Municipal Warehouse.',
        '',
        'Lote 1: Suministro de 50 luminarias LED',
        '',
        'Lote 2: Alumbrado Exterior',
        '',
        'Sección 2: Suministro principal',
      ].join('\n'),
    });
    assert.equal(doc.clauses.length, 5);
    assert.equal(doc.clauses[0]?.section, 'Section 1: Core Scope');
    assert.ok(doc.clauses[0]?.text.startsWith('Clause 1.1:'));
    assert.ok(doc.clauses[1]?.text.startsWith('Clause 1.2:'));
    assert.ok(doc.clauses[2]?.text.startsWith('Cláusula 2.1:'));
    assert.ok(doc.clauses[3]?.text.startsWith('Article 4:'));
    assert.ok(doc.clauses[4]?.text.startsWith('Lote 1:'));
    assert.ok(doc.clauses.every((c) => c.span.verified));
  });

  it('uses two-pass global-best alignment so edited copies do not steal unchanged exact matches', () => {
    const res = traceTender({
      caseId: 'two-pass',
      title: 'Two-pass Alignment',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'TP-1',
      currency: 'EUR',
      baseline: {
        id: 'tp-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: [
          'Section 1: Trays',
          'Cable tray galvanized steel supply quantity 50, priced per meter for east wing.',
          'Cable tray galvanized steel supply quantity 50, priced per meter for west wing.',
        ].join('\n'),
      },
      addenda: [
        {
          id: 'tp-a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-02-02',
          text: [
            'Section 1: Trays',
            'Cable tray galvanized steel supply quantity 50, priced per 10-unit box for west wing.',
            'Cable tray galvanized steel supply quantity 50, priced per meter for east wing.',
          ].join('\n'),
        },
      ],
      boqCsv: [
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent',
        'T-1,C-1.1,Cable tray east wing,meter,50,10.00,15.00,0',
        'T-2,C-1.2,Cable tray west wing,meter,50,10.00,15.00,0',
      ].join('\n'),
    });
    assert.equal(res.findings.length, 1);
    assert.equal(res.findings[0]?.clauseId, 'BASE-2');
    assert.equal(res.findings[0]?.changeType, 'unit_flip');
    assert.equal(res.spanValidation.invalidSpans, 0);
  });

  it('prevents false merges on unrelated clauses sharing one word and one number in the same section', () => {
    const res = traceTender({
      caseId: 'no-false-merge',
      title: 'No False Merge',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'NFM-1',
      currency: 'EUR',
      baseline: {
        id: 'nfm-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: 'Section 1: Structural Works\nSupply 10 steel anchor bolts.',
      },
      addenda: [
        {
          id: 'nfm-a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-02-02',
          text: 'Section 1: Structural Works\nInstall 10 steel handrails on mezzanine priced per 20-unit pack.',
        },
      ],
      boqCsv: [
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent',
        'S-1,C-1.1,Steel anchor bolts,unit,10,12.00,16.00,0',
      ].join('\n'),
    });
    assert.equal(res.findings.length, 1);
    assert.ok(res.findings[0]?.clauseId.startsWith('FREE-1-'));
    assert.equal(res.findings[0]?.proposedMultiplierFactor, null);
    assert.equal(res.lines[0]?.appliedMultiplier, 1);
    assert.equal(res.lines[0]?.costDeltaCents, 0);
  });

  it('retains 3-char technical/Incoterm tokens and Spanish freight words for alignment', () => {
    const res = traceTender({
      caseId: 'es-freight-align',
      title: 'Spanish Freight Align',
      buyer: 'Ayuntamiento',
      jurisdiction: 'EU',
      referenceCode: 'EFA-1',
      currency: 'EUR',
      baseline: {
        id: 'efa-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: 'Condiciones de entrega DAP obra.',
      },
      addenda: [
        {
          id: 'efa-a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-02-02',
          text: 'Condiciones de entrega DDP obra.',
        },
      ],
      boqCsv: [
        'codigo;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva;transporte',
        'LOG-1;C-4.1;Transporte y descarga;lote;1;1.000,00;1.300,00;21;true',
      ].join('\n'),
    });
    assert.equal(res.findings.length, 1);
    assert.equal(res.findings[0]?.clauseId, 'BASE-1');
    assert.equal(res.findings[0]?.changeType, 'freight_terms');
    assert.equal(res.findings[0]?.oldSpan.verified, true);
    assert.equal(res.findings[0]?.newSpan.verified, true);
    assert.deepEqual(res.findings[0]?.linkedLineIds, ['LOG-1']);
  });

  it('chains unmatched unstructured clauses introduced in Addendum 1 and amended in Addendum 2', () => {
    const res = traceTender({
      caseId: 'chain-unstruct',
      title: 'Chain Unstructured',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'CU-1',
      currency: 'EUR',
      baseline: {
        id: 'cu-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: 'Section 1: Core\nLED lighting supply remains as specified.',
      },
      addenda: [
        {
          id: 'cu-a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-02-02',
          text: 'Section 2: Standby\nBackup diesel generator 150kVA supply quantity 1, priced per unit.',
        },
        {
          id: 'cu-a2',
          kind: 'addendum',
          addendumSeq: 2,
          title: 'Add 2',
          reference: 'A2',
          issuedDate: '2027-02-05',
          text: 'Section 2: Standby\nBackup diesel generator 150kVA supply quantity 2, priced per unit.',
        },
      ],
      boqCsv: [
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent',
        'G-1,C-2.1,Backup diesel generator 150kVA,unit,1,20000.00,25000.00,0',
      ].join('\n'),
    });
    assert.equal(res.findings.length, 1);
    const f = res.findings[0]!;
    assert.equal(f.clauseId, 'FREE-1-1');
    assert.equal(f.hasChainedOverride, true);
    assert.equal(f.chain.length, 2);
    assert.equal(f.chain[0]?.addendumSeq, 1);
    assert.equal(f.chain[1]?.addendumSeq, 2);
    assert.equal(f.status, 'needs_review');
    assert.equal(f.proposedQuantityMilli, null);
    assert.equal(res.spanValidation.invalidSpans, 0);
  });
});

describe('F3 csv.ts and F6 import/export hardening regressions', () => {
  it('rejects unterminated quotes, invalid trailing quote chars, unquoted mid-field quotes, extra cols, and header-only CSVs', () => {
    assert.throws(() => parseCsvRows('a,b\n"unterminated,row'), /Unterminated quoted field/);
    assert.throws(() => parseCsvRows('a,b\n"bad"tail,ok'), /Unexpected character after closing quote/);
    assert.throws(() => parseCsvRows('a,b\nfoo"bar,ok'), /Unexpected quote inside unquoted field/);

    const headerOnly = parseBoqCsv('line_id,clause_ref,description,unit,quantity,unit_cost,unit_price\n   \n');
    assert.equal(headerOnly.lines.length, 0);
    assert.equal(headerOnly.errors.length, 1);
    assert.equal(headerOnly.errors[0]?.column, 'rows');

    const unclosed = parseBoqCsv(
      'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price\nL-1,C-1.1,"open quote,unit,1,10,12',
    );
    assert.equal(unclosed.lines.length, 0);
    assert.equal(unclosed.errors.length, 1);
    assert.equal(unclosed.errors[0]?.column, 'csv');
    assert.match(unclosed.errors[0]?.message ?? '', /Unterminated/);

    const extraCols = parseBoqCsv(
      [
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price',
        'L-1,C-1.1,Valid,unit,1,10,12',
        'L-2,C-1.2,Bad,comma,unit,1,10,12',
      ].join('\n'),
    );
    assert.equal(extraCols.lines.length, 1);
    assert.equal(extraCols.errors.length, 1);
    assert.equal(extraCols.errors[0]?.column, 'columns');

    assert.equal(detectCsvDelimiter('line_id\tclause_ref\tdescription\nL-1\tC-1.1\tItem'), '\t');
  });

  it('fails closed on JSON nesting depth > 8 and rejects non-string/non-number tax_percent and numeric fields', () => {
    const deep = JSON.stringify({
      lines: [
        {
          line_id: 'D-1',
          description: 'Too deep',
          quantity: 1,
          unit_cost: 10,
          unit_price: 12,
          meta: { a: { b: { c: { d: { e: { f: { g: { h: 1 } } } } } } } },
        },
      ],
    });
    const rDeep = parseBoqJson(deep);
    assert.equal(rDeep.lines.length, 0);
    assert.match(rDeep.errors[0]?.message ?? '', /nesting depth/i);

    const badTax = JSON.stringify([
      { line_id: 'T-1', description: 'Bool tax', quantity: 1, unit_cost: 10, unit_price: 12, tax_percent: true },
      { line_id: 'T-2', description: 'Obj tax', quantity: 1, unit_cost: 10, unit_price: 12, tax_percent: {} },
      { line_id: 'T-3', description: 'Bool qty', quantity: true, unit_cost: 10, unit_price: 12 },
    ]);
    const rTax = parseBoqJson(badTax);
    assert.equal(rTax.lines.length, 0);
    assert.equal(rTax.errors.length, 3);
    assert.equal(rTax.errors[0]?.column, 'tax_percent');
    assert.equal(rTax.errors[1]?.column, 'tax_percent');
    assert.equal(rTax.errors[2]?.column, 'quantity');
  });

  it('escapes/allowlists crafted numeric, enum, and csvErrors fields in HTML export', () => {
    const def = getCaseById('eu-solar-microgrid');
    const baseResult = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: { ...def.baseline },
      addenda: def.addenda.map((d) => ({ ...d })),
      boqCsv: `${def.boqCsv}\nBAD-ROW,C-9.9,Broken,unit,1,not_a_number,10,21,false,note`,
    });
    const payload = buildBidRevisionBriefPayload(baseResult, {}, '2027-02-12T00:00:00Z');
    assert.equal(payload.csvErrors?.length, 1);

    const crafted: BidRevisionBriefPayload = {
      ...payload,
      spanValidation: {
        ...payload.spanValidation,
        validSpans: '<img src=x onerror=alert(1)>' as unknown as number,
        totalSpans: '9<script>x</script>' as unknown as number,
      },
      documents: payload.documents.map((doc, i) =>
        i === 0
          ? {
              ...doc,
              addendumSeq: '1<script>a</script>' as unknown as number,
              clauseCount: '2<svg onload=alert(1)>' as unknown as number,
            }
          : doc,
      ),
      findings: payload.findings.map((f, i) =>
        i === 0
          ? {
              ...f,
              severity: 'critical" onclick="alert(1)' as unknown as 'critical',
              oldSpan: {
                ...f.oldSpan,
                startLine: '1<b>' as unknown as number,
                start: '0<script>' as unknown as number,
              },
            }
          : f,
      ),
      lines: payload.lines.map((l, i) =>
        i === 0
          ? {
              ...l,
              unitFlipped: true,
              appliedMultiplier: '10<script>m</script>' as unknown as number,
            }
          : l,
      ),
      csvErrors: [
        {
          row: '3<img src=x>' as unknown as number,
          column: '<script>col</script>',
          message: 'bad <b>row</b>',
        },
      ],
    };

    const html = renderBidRevisionBriefHtml(crafted);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<img src=x/i);
    assert.doesNotMatch(html, /<svg onload/i);
    assert.doesNotMatch(html, /onclick=/i);
    assert.match(html, /class="badge sev-medium"/);
    assert.match(html, /Schedule Validation Issues \(1\)/);
    assert.match(html, /&lt;script&gt;col&lt;\/script&gt;/);
    assert.match(html, /bad &lt;b&gt;row&lt;\/b&gt;/);
    assert.match(html, />0\/0 exact</);
  });

  it('preserves full formatted currency amounts in freight term labels while keeping unsupported surcharges for review', () => {
    const baseText =
      '\uFEFFSección 1: Cableado principal\n' +
      '[C-1.1] Suministro de cable armado 3x185mm2, cantidad 100, precio por unidad.\n\n' +
      'Sección 2: Logística\n' +
      '[C-4.1] Entrega DAP Almacén Municipal según EN 50525.\n';
    const add1Text =
      '# Adenda 1\n' +
      '[C-1.1] (modifica C-1.1) Suministro de cable armado 3x185mm2, cantidad 100, precio por rollo de 10 unidades.\n';
    const add2Text =
      '# Adenda 2\n' +
      '[C-4.1] (amends C-4.1) Entrega DDP Almacén Municipal con recargo de transporte de 1.500,00 €.\n';
    const scheduleJson = JSON.stringify({
      partidas: [
        {
          codigo: 'CAB-01',
          categoria: 'Eléctrico',
          clausula: 'C-1.1',
          descripcion: 'Cable armado 3x185mm2',
          unidad: 'unidad',
          cantidad: '100',
          coste_unitario: '20,00 €',
          precio_unitario: '28,00 €',
          iva: '21%',
          transporte: false,
          notas: 'Subida JSON',
        },
        {
          codigo: 'LOG-01',
          categoria: 'Logística',
          clausula: 'C-4.1',
          descripcion: 'Transporte a obra',
          unidad: 'lote',
          cantidad: 1,
          coste_unitario: '800,00 €',
          precio_unitario: '1.100,00 €',
          iva: 21,
          transporte: true,
          notas: 'Flete',
        },
      ],
    });

    const res = traceTender({
      caseId: 'custom-upload',
      title: 'Custom Freight C-4.1',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'CUSTOM-2027-01',
      currency: 'EUR',
      baseline: {
        id: 'custom-baseline',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'RFP-CUSTOM-0',
        issuedDate: '2026-12-26',
        text: baseText,
      },
      addenda: [
        {
          id: 'custom-add-1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Adenda 1',
          reference: 'ADD-1',
          issuedDate: '2026-12-26',
          text: add1Text,
        },
        {
          id: 'custom-add-2',
          kind: 'addendum',
          addendumSeq: 2,
          title: 'Adenda 2',
          reference: 'ADD-2',
          issuedDate: '2026-12-26',
          text: add2Text,
        },
      ],
      boqCsv: scheduleJson,
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);

    const freight = res.findings.find((f) => f.clauseId === 'C-4.1')!;
    assert.equal(freight.changeType, 'freight_terms');
    assert.equal(freight.status, 'needs_review');
    assert.equal(freight.proposedFlatFeeCents, null);
    assert.equal(freight.oldValueLabel, 'DAP Almacén Municipal según EN 50525');
    assert.equal(
      freight.newValueLabel,
      'DDP Almacén Municipal con recargo de transporte de 1.500,00 €',
    );
    assert.equal(
      freight.newSpan.quote,
      '[C-4.1] (amends C-4.1) Entrega DDP Almacén Municipal con recargo de transporte de 1.500,00 €.',
    );
    assert.equal(freight.newSpan.verified, true);

    const logLine = res.lines.find((l) => l.lineId === 'LOG-01')!;
    assert.equal(logLine.additionalFeeCents, 0);
    assert.equal(logLine.costDeltaCents, 0);
    assert.equal(logLine.needsReview, true);

    // Also verify prefix euro and US dollar formats inside freight terms without truncating numbers or swallowing clause commas.
    const prefixEuroRes = traceTender({
      caseId: 'freight-currency-formats',
      title: 'Freight Currency Formats',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'FCF-1',
      currency: 'EUR',
      baseline: {
        id: 'fcf-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2026-12-26',
        text: '[C-4.1] Entrega DAP Obra.\n[C-4.2] Delivery DAP Port Berth 4.',
      },
      addenda: [
        {
          id: 'fcf-a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A',
          issuedDate: '2026-12-26',
          text:
            '[C-4.1] (amends C-4.1) Entrega DDP Obra con grúa €1.500,00, entrega nocturna.\n' +
            '[C-4.2] (amends C-4.2) Delivery DDP Yard with surcharge of $2,450.50.',
        },
      ],
      boqCsv:
        'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag\n' +
        'L-1,C-4.1,Freight ES,lot,1,500.00,650.00,0,true\n' +
        'L-2,C-4.2,Freight US,lot,1,500.00,650.00,0,true',
    });
    assert.equal(
      prefixEuroRes.findings.find((f) => f.clauseId === 'C-4.1')?.newValueLabel,
      'DDP Obra con grúa €1.500,00',
    );
    assert.equal(
      prefixEuroRes.findings.find((f) => f.clauseId === 'C-4.2')?.newValueLabel,
      'DDP Yard with surcharge of $2,450.50',
    );
    assert.equal(prefixEuroRes.spanValidation.invalidSpans, 0);
  });
});
