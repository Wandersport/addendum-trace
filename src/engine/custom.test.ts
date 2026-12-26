import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import { detectCsvDelimiter, MAX_BOQ_ROWS, parseBoqCsv } from './csv.ts';
import {
  classifyClauseChange,
  detectAmbiguityReasons,
  extractExplicitFeeCents,
  extractQuantityValue,
  extractStandards,
  extractUnitSpec,
} from './diff.ts';
import {
  buildBidRevisionBriefPayload,
  renderBidRevisionBriefHtml,
  renderBidRevisionBriefJson,
} from './export.ts';
import {
  createCustomStarterDraft,
  detectScheduleFormat,
  linesToCanonicalCsv,
  MAX_TEXT_UPLOAD_BYTES,
  parseBoqJson,
  parseBoqSchedule,
  sanitizeUploadFilename,
  SCHEDULE_UPLOAD_EXTENSIONS,
  stripBom,
  TEXT_UPLOAD_EXTENSIONS,
  validateUploadFile,
} from './import.ts';
import { parseDecimalToCents, parseDecimalToMilli, parsePercentToBps } from './money.ts';
import { indexDocument } from './parser.ts';
import { sliceUnicodeSpan } from './sha256.ts';
import { traceTender } from './tracer.ts';
import type { TraceRequest } from './types.ts';

function requestFromCase(caseId: string): TraceRequest {
  const def = getCaseById(caseId);
  return {
    caseId: def.id,
    title: def.title,
    buyer: def.buyer,
    jurisdiction: def.jurisdiction,
    referenceCode: def.referenceCode,
    currency: def.currency,
    baseline: { ...def.baseline },
    addenda: def.addenda.map((doc) => ({ ...doc })),
    boqCsv: def.boqCsv,
  };
}

function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('custom paste/upload mode, arbitrary text, and headings', () => {
  it('traces arbitrary unbracketed baseline and addendum plain text with exact verified spans', () => {
    const baseText = `Section 1: Lighting Supply
Luminaire LED 60W supply quantity 100, priced per unit for municipal plaza lighting.
Conduit steel piping remains unchanged across all zones.

Section 2: Logistics
Delivery terms are DAP Municipal Warehouse.`;

    const addText = `Section 1: Lighting Supply
Luminaire LED 60W supply quantity 100, priced per 10-unit box for municipal plaza lighting.
Conduit steel piping remains unchanged across all zones.

Section 2: Logistics
Delivery terms are DDP Entrega en Obra with crane offload as directed.`;

    const res = traceTender({
      caseId: 'arb-plain',
      title: 'Arbitrary Plain Text Tender',
      buyer: 'Civic Works',
      jurisdiction: 'EU',
      referenceCode: 'ARB-01',
      currency: 'EUR',
      baseline: {
        id: 'arb-b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B0',
        issuedDate: '2027-02-01',
        text: baseText,
      },
      addenda: [
        {
          id: 'arb-a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-02-05',
          text: addText,
        },
      ],
      boqCsv: `line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes
L-1,Lighting,C-1.1,"Luminaire LED 60W plaza",unit,100,120.00,160.00,21,false,"Base"
L-2,Freight,C-4.1,"Municipal warehouse delivery",lot,1,1000.00,1300.00,21,true,"Freight"`,
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    // Unchanged conduit sentence omitted; 2 changed paragraphs emitted.
    assert.equal(res.findings.length, 2);

    const light = res.findings.find((f) => f.changeType === 'unit_flip')!;
    assert.ok(light);
    assert.equal(light.status, 'needs_review');
    assert.equal(light.section, 'Section 1: Lighting Supply');
    assert.equal(light.oldSpan.verified, true);
    assert.equal(light.newSpan.verified, true);
    assert.equal(sliceUnicodeSpan(baseText, light.oldSpan.start, light.oldSpan.end), light.oldSpan.quote);
    assert.equal(sliceUnicodeSpan(addText, light.newSpan.start, light.newSpan.end), light.newSpan.quote);
    assert.equal(light.oldSpan.startLine, 2);
    assert.equal(light.newSpan.startLine, 2);
    assert.deepEqual(light.linkedLineIds, ['L-1']);
    assert.ok(light.reviewReasons.some((r) => /lexical overlap/i.test(r)));

    const l1 = res.lines.find((l) => l.lineId === 'L-1')!;
    assert.equal(l1.appliedMultiplier, 10);
    assert.equal(l1.revisedCostCents, 12000000);
    assert.equal(l1.needsReview, true);

    const freight = res.findings.find((f) => f.changeType === 'freight_terms')!;
    assert.ok(freight);
    assert.equal(freight.status, 'needs_review');
    assert.deepEqual(freight.linkedLineIds, ['L-2']);
  });

  it('supports plain-text headings in English and Spanish without swallowing body prose', () => {
    const doc = indexDocument({
      id: 'hdg-doc',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Headings',
      reference: 'HDG-1',
      issuedDate: '2027-02-01',
      text: `Sección 1: Alumbrado Público
Suministro de luminarias LED 90W.

CAPÍTULO 2: Garantías
La fianza será del 5% del contrato.

Annex 3: Special Pricing Notes
Unit price is €120,00 per luminaire for lot A.`,
    });

    assert.equal(doc.clauses.length, 3);
    assert.equal(doc.clauses[0]?.section, 'Sección 1: Alumbrado Público');
    assert.equal(doc.clauses[1]?.section, 'CAPÍTULO 2: Garantías');
    assert.equal(doc.clauses[2]?.section, 'Annex 3: Special Pricing Notes');
    assert.ok(doc.clauses.every((c) => c.span.verified));
  });

  it('omits unchanged unstructured paragraphs and keeps live recost on edit', () => {
    const baseText = `Section 1: Core
Pump assembly supply quantity 10, priced per unit.`;
    const makeReq = (addText: string): TraceRequest => ({
      caseId: 'unstruct-edit',
      title: 'Edit Check',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'UE-1',
      currency: 'EUR',
      baseline: { id: 'b', kind: 'baseline', addendumSeq: 0, title: 'B', reference: 'B', issuedDate: '2027-01-01', text: baseText },
      addenda: [{ id: 'a', kind: 'addendum', addendumSeq: 1, title: 'A', reference: 'A', issuedDate: '2027-01-02', text: addText }],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
P-1,C-1.1,"Pump assembly",unit,10,500.00,650.00,21`,
    });

    const unchanged = traceTender(makeReq(baseText));
    assert.equal(unchanged.findings.length, 0);
    assert.equal(unchanged.summary.costDeltaCents, 0);

    const edited20 = traceTender(makeReq(`Section 1: Core\nPump assembly supply quantity 10, priced per 20-unit box.`));
    assert.equal(edited20.lines[0]?.appliedMultiplier, 20);
    assert.equal(edited20.lines[0]?.revisedCostCents, 10000000);
    assert.equal(edited20.findings[0]?.status, 'needs_review');

    const edited5 = traceTender(makeReq(`Section 1: Core\nPump assembly supply quantity 10, priced per 5-unit box.`));
    assert.equal(edited5.lines[0]?.appliedMultiplier, 5);
    assert.equal(edited5.lines[0]?.revisedCostCents, 2500000);
    assert.notEqual(edited20.documents[1]?.sha256, edited5.documents[1]?.sha256);
  });

  it('preserves exact Unicode offsets and SHA-256 on BOM-prefixed docs with emoji and accents', () => {
    const rawBase = '\uFEFF# 🚧 València Pliego €\n\n[C-1.1] Luminarias LED 60W: cantidad 10, precio por unidad.\n';
    const rawAdd = '\uFEFFSección 1: Logística\nNota al pie: Entrega DDP Obra con grúa €1.500,00.\n';

    const base = indexDocument({ id: 'bom-b', kind: 'baseline', addendumSeq: 0, title: 'BOM B', reference: 'BB', issuedDate: '2027-01-01', text: rawBase });
    const add = indexDocument({ id: 'bom-a', kind: 'addendum', addendumSeq: 1, title: 'BOM A', reference: 'BA', issuedDate: '2027-01-02', text: rawAdd });

    assert.equal(base.sha256, nodeSha256(rawBase));
    assert.equal(base.clauses.length, 1);
    assert.equal(base.clauses[0]?.span.verified, true);
    assert.equal(sliceUnicodeSpan(rawBase, base.clauses[0]!.span.start, base.clauses[0]!.span.end), base.clauses[0]!.span.quote);

    assert.equal(add.sha256, nodeSha256(rawAdd));
    assert.equal(add.clauses.length, 1);
    assert.equal(add.clauses[0]?.isFootnote, true);
    assert.equal(add.clauses[0]?.span.verified, true);
    assert.equal(sliceUnicodeSpan(rawAdd, add.clauses[0]!.span.start, add.clauses[0]!.span.end), add.clauses[0]!.span.quote);
  });

  it('handles BOM on line 1 unstructured prose without breaking span verification', () => {
    const raw = '\uFEFFSupply quantity 20 units of steel valves priced per unit.';
    const doc = indexDocument({ id: 'bom-raw', kind: 'baseline', addendumSeq: 0, title: 'BOM Raw', reference: 'BR', issuedDate: '2027-01-01', text: raw });
    assert.equal(doc.clauses.length, 1);
    assert.equal(doc.clauses[0]?.span.verified, true);
    assert.equal(doc.clauses[0]?.span.quote, 'Supply quantity 20 units of steel valves priced per unit.');
    assert.equal(sliceUnicodeSpan(raw, doc.clauses[0]!.span.start, doc.clauses[0]!.span.end), doc.clauses[0]!.span.quote);
  });

  it('traces createCustomStarterDraft cleanly out of the box with zero errors', () => {
    const starter = createCustomStarterDraft();
    const res = traceTender({
      caseId: starter.caseId,
      title: starter.title,
      buyer: starter.buyer,
      jurisdiction: starter.jurisdiction,
      referenceCode: starter.referenceCode,
      currency: starter.currency,
      baseline: starter.baseline,
      addenda: starter.addenda,
      boqCsv: starter.boqCsv,
    });
    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.equal(res.lines.length, 3);
    assert.equal(res.lines.find((l) => l.lineId === 'CUST-101')?.appliedMultiplier, 10);
    assert.equal(res.lines.find((l) => l.lineId === 'CUST-201')?.additionalFeeCents, 150000);
    assert.ok(res.findings.every((f) => f.status === 'needs_review'));
    assert.ok(res.summary.costDeltaCents > 0);
  });
});

describe('bilingual ES/EN directives, extractors, and 4th case', () => {
  it('parses all Spanish directive types and footnote refs', () => {
    const doc = indexDocument({
      id: 'es-dir',
      kind: 'addendum',
      addendumSeq: 2,
      title: 'Directivas',
      reference: 'AD-2',
      issuedDate: '2027-02-10',
      text: `# Sección 1
[C-1.1] (modifica C-1.1) Texto modificado.
[C-1.2] (sustituye a Adenda 1 en C-1.2) Texto prevalente.
[C-1.3] (revierte Adenda 1 en C-1.3) Texto revertido.
[C-1.4] (revierte parcialmente Adenda 1 en C-1.4 respecto a cantidad) Texto parcial.
[C-1.5] (nueva cláusula) Texto añadido.
[FN-1] (nota al pie ref: C-4.1) Entrega DDP obra.`,
    });
    assert.equal(doc.clauses.length, 6);
    assert.equal(doc.clauses[0]?.action, 'amend');
    assert.equal(doc.clauses[1]?.action, 'override');
    assert.equal(doc.clauses[2]?.action, 'revert');
    assert.equal(doc.clauses[3]?.action, 'partial_revert');
    assert.equal(doc.clauses[3]?.revertAttribute, 'cantidad');
    assert.equal(doc.clauses[4]?.action, 'add');
    assert.equal(doc.clauses[5]?.isFootnote, true);
    assert.equal(doc.clauses[5]?.targetClauseId, 'C-4.1');
  });

  it('extracts Spanish pack units, quantities, explicit fees, negations, standards, and ambiguities', () => {
    assert.deepEqual(extractUnitSpec('precio por caja de 10 unidades'), {
      label: 'por caja de 10 unidades',
      packSize: 10,
      baseUnit: 'unidades',
    });
    assert.deepEqual(extractUnitSpec('precio por palé de 12 módulos'), {
      label: 'por palé de 12 módulos',
      packSize: 12,
      baseUnit: 'módulos',
    });
    assert.deepEqual(extractUnitSpec('precio por unidad'), {
      label: 'por unidad',
      packSize: 1,
      baseUnit: 'unidad',
    });

    assert.deepEqual(extractQuantityValue('suministro de cantidad 1.200 unidades'), {
      raw: '1200',
      qtyMilli: 1200000,
      unitHint: 'unidades',
    });
    assert.equal(extractQuantityValue('garantía de 24 meses'), null);

    assert.equal(extractExplicitFeeCents('incluir cuota fija de 4.800,00 €. '), 480000);
    assert.equal(extractExplicitFeeCents('tasa obligatoria de €1.250,50'), 125050);
    assert.equal(extractExplicitFeeCents('sin cuota fija de 4.800,00 €'), null);
    assert.equal(extractExplicitFeeCents('exento de tasa de 1.000,00 €'), null);
    assert.equal(extractExplicitFeeCents('cuota fija de 1.000,00 € bonificada'), null);

    const stds = extractStandards('Según UNE-EN 13201-2:2016, EN 12464-1:2021 y REBT ITC-BT-09.');
    assert.deepEqual(stds, ['UNE-EN 13201-2:2016', 'EN 12464-1:2021', 'REBT ITC-BT-09']);

    const ambs = detectAmbiguityReasons(
      'Descarga con grúa y entrega nocturna a cargo del contratista según indicaciones, por confirmar cuando proceda.',
      'freight_terms',
    );
    assert.ok(ambs.length >= 4);

    const esMandate = classifyClauseChange(
      'La auditoría ISO 50001 es opcional.',
      'La auditoría ISO 50001 es obligatoria en 21 días naturales; incluir cuota fija de 4.800,00 €.',
      false,
    );
    assert.equal(esMandate.changeType, 'negated_mandate');
    assert.equal(esMandate.proposedFlatFeeCents, 480000);
  });

  it('traces 4th bilingual ES/EN case with exact deterministic cost, margin drift, and verified spans', () => {
    const res = traceTender(requestFromCase('es-municipal-energy-retrofit'), {
      nowIso: '2027-02-23T00:00:00Z',
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.equal(res.currency, 'EUR');
    assert.equal(res.jurisdiction, 'EU');
    assert.equal(res.lines.length, 7);

    const led = res.lines.find((l) => l.lineId === 'LIC-101')!;
    assert.equal(led.unitFlipped, true);
    assert.equal(led.appliedMultiplier, 10);
    assert.equal(led.baselineCostCents, 3330000);
    assert.equal(led.revisedCostCents, 33300000);
    assert.equal(led.costDeltaCents, 29970000);

    const hp = res.lines.find((l) => l.lineId === 'LIC-102')!;
    assert.equal(hp.baselineQtyMilli, 8000);
    assert.equal(hp.revisedQtyMilli, 10000);
    assert.equal(hp.baselineCostCents, 8960000);
    assert.equal(hp.revisedCostCents, 11200000);
    const hpFinding = res.findings.find((f) => f.clauseId === 'C-1.2')!;
    assert.equal(hpFinding.hasChainedOverride, true);
    assert.equal(hpFinding.chainStatus, 'partially_reverted');
    assert.equal(hpFinding.chain.length, 2);

    const audit = res.lines.find((l) => l.lineId === 'LIC-201')!;
    assert.equal(audit.additionalFeeCents, 480000);
    assert.equal(res.findings.find((f) => f.clauseId === 'C-2.1')?.changeType, 'negated_mandate');

    const std = res.findings.find((f) => f.clauseId === 'C-2.2')!;
    assert.equal(std.changeType, 'standard_reference');
    assert.equal(std.status, 'needs_review');
    assert.ok(res.standards.some((s) => s.code === 'EN 12464-1:2021'));
    assert.ok(res.standards.some((s) => s.code === 'UNE-EN 13201-2:2016'));
    assert.equal(res.summary.externalVerifiedCount, 0);

    const bond = res.findings.find((f) => f.clauseId === 'C-3.1')!;
    assert.equal(bond.changeType, 'warranty_or_bond');
    assert.equal(bond.oldValueLabel, '5%');
    assert.equal(bond.newValueLabel, '10%');

    const sched = res.findings.find((f) => f.clauseId === 'C-3.2')!;
    assert.equal(sched.changeType, 'deadline_change');
    assert.equal(sched.oldValueLabel, '20 semanas');
    assert.equal(sched.newValueLabel, '14 semanas');

    const freight = res.findings.find((f) => f.clauseId === 'C-4.1')!;
    assert.equal(freight.changeType, 'freight_terms');
    assert.equal(freight.isFootnote, true);
    assert.equal(freight.status, 'needs_review');
    assert.equal(freight.oldSpan.verified, true);
    assert.ok(freight.oldSpan.quote.includes('[FN-1]'));

    assert.ok(res.summary.baselineMarginBps > 0);
    assert.ok(res.summary.revisedMarginBps < 0);
    assert.ok(res.summary.marginDriftBps < -5000);
    assert.ok(res.summary.targetMarginBidExTaxCents > res.summary.revisedCostCents);
  });

  it('keeps offline fixtures distinct from verified_live and handles out-of-order addenda on 4th case', () => {
    const def = getCaseById('es-municipal-energy-retrofit');
    const withFixtures = traceTender({
      ...requestFromCase('es-municipal-energy-retrofit'),
      useOfflineSampleFixtures: true,
      externalStandards: def.offlineStandardFixtures,
    });
    assert.equal(withFixtures.summary.externalVerifiedCount, 0);
    assert.equal(withFixtures.standards.find((s) => s.code === 'EN 12464-1:2021')?.status, 'offline_sample_fixture');
    assert.equal(withFixtures.standards.find((s) => s.code === 'ISO 50001')?.status, 'external_unverified');

    const req = requestFromCase('es-municipal-energy-retrofit');
    const ordered = traceTender(req, { nowIso: '2027-02-23T00:00:00Z' });
    const reversed = traceTender({ ...req, addenda: [...req.addenda].reverse() }, { nowIso: '2027-02-23T00:00:00Z' });
    assert.equal(reversed.summary.revisedCostCents, ordered.summary.revisedCostCents);
    assert.equal(reversed.summary.marginDriftBps, ordered.summary.marginDriftBps);
  });
});

describe('Spanish decimal/currency parsing, CSV semicolon, JSON schedules, and safety', () => {
  it('parses Spanish decimal, thousands, space-grouped, and currency values accurately', () => {
    assert.equal(parseDecimalToCents('18,50'), 1850);
    assert.equal(parseDecimalToCents('1.234,56'), 123456);
    assert.equal(parseDecimalToCents('1.234.567'), 123456700);
    assert.equal(parseDecimalToCents('€3.500,00'), 350000);
    assert.equal(parseDecimalToCents('3.500,00 €'), 350000);
    assert.equal(parseDecimalToCents('EUR 1 250,75'), 125075);
    assert.equal(parseDecimalToCents('-2.400,50 €'), -240050);
    assert.equal(parseDecimalToCents('€ 0,99'), 99);
    assert.equal(parseDecimalToCents('$1,250.00'), 125000);
    assert.equal(parseDecimalToMilli('0,125'), 125);
    assert.equal(parseDecimalToMilli('1.200,5'), 1200500);
    assert.equal(parsePercentToBps('21,5%'), 2150);
    assert.equal(parsePercentToBps('10,00 %'), 1000);
  });

  it('rejects malformed currency strings, ambiguous symbols, and currency in quantities', () => {
    assert.throws(() => parseDecimalToCents('12€34'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('€$10'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('€ 10 €'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('1 23,45'), /Invalid decimal/);
    assert.throws(() => parseDecimalToCents('1.2.3'), /Invalid decimal/);
    assert.throws(() => parseDecimalToMilli('€10'), /Invalid decimal/);
    assert.throws(() => parseDecimalToMilli('10 EUR'), /Invalid decimal/);
  });

  it('detects semicolon delimiter safely and parses BOM-prefixed Spanish Excel CSV', () => {
    assert.equal(detectCsvDelimiter('a,b,c\n1,2,3'), ',');
    assert.equal(detectCsvDelimiter('\uFEFFa;b;c\n1;2;3'), ';');
    assert.equal(detectCsvDelimiter('"a;b",c,d\n1,2,3'), ',');

    const raw =
      '\uFEFFcodigo;categoria;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva;transporte;notas\r\n' +
      'ES-1;Alumbrado;C-1.1;"Luminaria; LED 90W";unidad;10;185,50 €;245,00 €;21%;sí;"Con punto y coma"\r\n' +
      'ES-2;Logística;C-4.1;"Portes";lote;1;1.200,00;1.500,00;10;verdadero;"OK"\r\n';
    const parsed = parseBoqCsv(raw);
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.lines[0]?.unitCostCents, 18550);
    assert.equal(parsed.lines[0]?.shippingFlag, true);
    assert.equal(parsed.lines[0]?.taxBps, 2100);
    assert.equal(parsed.lines[1]?.unitCostCents, 120000);
    assert.equal(parsed.lines[1]?.unitPriceCents, 150000);
  });

  it('parses JSON cost schedule arrays and bilingual wrapper objects', () => {
    const arrJson = JSON.stringify([
      {
        line_id: 'J-1',
        category: 'Electrical',
        clause_ref: 'C-1.1',
        description: 'Armored cable',
        unit: 'meter',
        quantity: 400,
        unit_cost: 18.5,
        unit_price: 24,
        tax_percent: 21,
        shipping_flag: false,
      },
    ]);
    assert.equal(detectScheduleFormat(arrJson), 'json');
    const r1 = parseBoqSchedule(arrJson);
    assert.equal(r1.format, 'json');
    assert.equal(r1.errors.length, 0);
    assert.equal(r1.lines[0]?.unitCostCents, 1850);

    for (const wrapper of ['lines', 'items', 'boq', 'partidas', 'schedule']) {
      const wrapped = `\uFEFF${JSON.stringify({
        [wrapper]: [
          {
            codigo: 'W-1',
            categoria: 'Alumbrado',
            clausula: 'C-1.1',
            descripcion: 'Luminaria, vial; 90W',
            unidad: 'unidad',
            cantidad: '12,5',
            coste_unitario: '1.200,50 €',
            precio_unitario: '1.500,00 €',
            iva: '21%',
            transporte: 'si',
          },
        ],
      })}`;
      const rw = parseBoqSchedule(wrapped);
      assert.equal(rw.errors.length, 0, `wrapper ${wrapper} failed`);
      assert.equal(rw.lines[0]?.qtyMilli, 12500);
      assert.equal(rw.lines[0]?.unitCostCents, 120050);
      assert.equal(rw.lines[0]?.shippingFlag, true);

      const roundTripCsv = linesToCanonicalCsv(rw.lines);
      const reparsed = parseBoqCsv(roundTripCsv);
      assert.equal(reparsed.errors.length, 0);
      assert.equal(reparsed.lines[0]?.description, 'Luminaria, vial; 90W');
      assert.equal(reparsed.lines[0]?.unitCostCents, 120050);
    }
  });

  it('rejects malformed JSON schedules, prototype pollution, and excess rows gracefully', () => {
    assert.ok(parseBoqJson('{bad json').errors.length > 0);
    assert.equal(parseBoqJson('{bad json').lines.length, 0);
    assert.ok(parseBoqJson('{"other":[]}').errors.length > 0);
    assert.ok(parseBoqJson('[]').errors.length > 0);
    assert.ok(parseBoqJson('[123]').errors.length > 0);
    assert.ok(parseBoqJson('[{"line_id":"A","description":"X"}]').errors.length > 0);
    assert.ok(parseBoqJson('{"lines":[{"line_id":"A","description":"X","quantity":1,"unit_cost":1,"unit_price":2},{"line_id":"A","description":"Y","quantity":1,"unit_cost":1,"unit_price":2}]}').errors.length === 1);
    assert.ok(parseBoqJson('[{"line_id":"A","description":"X","quantity":-1,"unit_cost":1,"unit_price":2}]').errors.length === 1);
    assert.ok(parseBoqJson('[{"line_id":"A","description":"X","quantity":1,"unit_cost":1,"unit_price":2,"tax_percent":80}]').errors.length === 1);
    assert.match(parseBoqJson('{"__proto__":{"polluted":true},"lines":[]}').errors[0]?.message ?? '', /Unsafe object key/);
    assert.match(parseBoqJson('[{"constructor":{"x":1},"line_id":"A","description":"X","quantity":1,"unit_cost":1,"unit_price":2}]').errors[0]?.message ?? '', /Unsafe object key/);

    const tooManyJson = JSON.stringify(
      Array.from({ length: MAX_BOQ_ROWS + 1 }, (_, i) => ({
        line_id: `J-${i}`,
        description: `Item ${i}`,
        quantity: 1,
        unit_cost: 10,
        unit_price: 12,
      })),
    );
    const overJson = parseBoqJson(tooManyJson);
    assert.equal(overJson.lines.length, 0);
    assert.equal(overJson.errors[0]?.column, 'row_limit');
  });

  it('rejects excess CSV rows cleanly and feeds traceTender zero lines with errors for UI fallback', () => {
    const header = 'line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent';
    const rows = Array.from({ length: MAX_BOQ_ROWS + 1 }, (_, i) => `C-${i},C-1.1,Item ${i},unit,1,1,2,0`);
    const overCsv = parseBoqCsv([header, ...rows].join('\n'));
    assert.equal(overCsv.lines.length, 0);
    assert.equal(overCsv.errors[0]?.column, 'row_limit');

    const badTrace = traceTender({
      ...requestFromCase('es-municipal-energy-retrofit'),
      boqCsv: '{invalid json',
    });
    assert.equal(badTrace.lines.length, 0);
    assert.ok(badTrace.csvErrors.length > 0);
    assert.ok(badTrace.spanValidation.invalidSpans === 0);
  });

  it('validates upload filenames, extensions, empty files, and byte size caps', () => {
    assert.equal(sanitizeUploadFilename('../../etc/passwd.txt'), 'passwd.txt');
    assert.equal(sanitizeUploadFilename('bad\u0000name\n.md'), 'badname.md');
    assert.equal(stripBom('\uFEFFhello'), 'hello');

    assert.equal(validateUploadFile({ name: 'rfp.txt', size: 1024 }, TEXT_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Baseline').ok, true);
    assert.equal(validateUploadFile({ name: 'rfp.md', size: 2048 }, TEXT_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Baseline').ok, true);
    assert.equal(validateUploadFile({ name: 'evil.html', size: 100 }, TEXT_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Baseline').ok, false);
    assert.equal(validateUploadFile({ name: 'empty.txt', size: 0 }, TEXT_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Baseline').ok, false);
    assert.equal(validateUploadFile({ name: 'huge.txt', size: MAX_TEXT_UPLOAD_BYTES + 1 }, TEXT_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Baseline').ok, false);
    assert.equal(validateUploadFile({ name: 'schedule.json', size: 4096 }, SCHEDULE_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Schedule').ok, true);
    assert.equal(validateUploadFile({ name: 'schedule.exe', size: 100 }, SCHEDULE_UPLOAD_EXTENSIONS, MAX_TEXT_UPLOAD_BYTES, 'Schedule').ok, false);
  });

  it('renders XSS-safe HTML and JSON exports for custom unstructured JSON-schedule tenders', () => {
    const xss = `<svg onload=alert('x')><script>alert(1)</script>`;
    const result = traceTender(
      {
        caseId: 'custom-xss',
        title: `Licitación ${xss}`,
        buyer: `Ayuntamiento ${xss}`,
        jurisdiction: 'EU',
        referenceCode: `LIC-${xss}`,
        currency: 'EUR',
        baseline: {
          id: 'cb',
          kind: 'baseline',
          addendumSeq: 0,
          title: 'Base',
          reference: 'B0',
          issuedDate: '2027-02-01',
          text: `Sección 1: ${xss}\nLuminaria LED ${xss} cantidad 10, precio por unidad.`,
        },
        addenda: [
          {
            id: 'ca',
            kind: 'addendum',
            addendumSeq: 1,
            title: 'Add 1',
            reference: 'A1',
            issuedDate: '2027-02-02',
            text: `Sección 1: ${xss}\nLuminaria LED ${xss} cantidad 10, precio por caja de 10 unidades según EN 12464-1:2021.`,
          },
        ],
        boqCsv: JSON.stringify({
          partidas: [
            {
              codigo: `L-${xss}`,
              clausula: 'C-1.1',
              descripcion: `Luminaria LED ${xss}`,
              unidad: 'unidad',
              cantidad: 10,
              coste_unitario: '100,00 €',
              precio_unitario: '140,00 €',
              iva: '21%',
            },
          ],
        }),
        externalStandards: [
          {
            code: 'EN 12464-1:2021',
            status: 'retrieved_unverified',
            title: xss,
            url: 'data:text/html,<script>alert(9)</script>',
            fetchedAt: '2027-02-02T00:00:00Z',
            snippet: `Note ${xss}`,
            snippetSha256: 'abc',
            clauseIds: ['BASE-1'],
            provider: 'tavily',
          },
        ],
      },
      { nowIso: '2027-02-02T00:00:00Z' },
    );

    const payload = buildBidRevisionBriefPayload(
      result,
      {
        'F-BASE-1': {
          findingId: 'F-BASE-1',
          status: 'accepted',
          note: `Decision ${xss}`,
          decidedAt: '2027-02-02T00:00:00Z',
        },
      },
      '2027-02-02T00:00:00Z',
    );
    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Content-Security-Policy/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<svg onload/i);
    assert.doesNotMatch(html, /data:text\/html/i);
    assert.match(html, /&lt;svg onload=alert\(&#39;x&#39;\)&gt;/);

    const json = renderBidRevisionBriefJson(payload);
    const parsed = JSON.parse(json) as typeof payload;
    assert.equal(parsed.currency, 'EUR');
    assert.equal(parsed.lines[0]?.appliedMultiplier, 10);
    assert.equal(parsed.lines[0]?.revisedCostCents, 1000000);
    assert.equal(parsed.standards[0]?.url, null);
  });

  it('passes Spanish semicolon CSV schedule for the 4th case directly through traceTender', () => {
    const def = getCaseById('es-municipal-energy-retrofit');
    assert.equal(detectCsvDelimiter(def.boqCsv), ';');
    const res = traceTender(requestFromCase(def.id));
    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.equal(res.summary.totalLines, 7);
    assert.equal(res.summary.unitFlipCount, 1);
    assert.equal(res.summary.negatedMandateCount, 1);
    assert.equal(res.summary.chainedOverrideCount, 1);
    assert.equal(res.summary.freightTermCount, 1);
  });

  it('accepts custom camelCase JSON schedule keys and numeric booleans', () => {
    const json = JSON.stringify({
      items: [
        {
          lineId: 'CM-1',
          clauseRef: 'C-1.1',
          description: 'Telemetry gateway',
          unit: 'unit',
          qty: 2,
          unitCost: 250.5,
          unitPrice: 325.75,
          vatPercent: 21,
          shippingFlag: 1,
          notes: 'CamelCase row',
        },
      ],
    });
    const parsed = parseBoqSchedule(json);
    assert.equal(parsed.format, 'json');
    assert.equal(parsed.errors.length, 0);
    assert.equal(parsed.lines[0]?.lineId, 'CM-1');
    assert.equal(parsed.lines[0]?.qtyMilli, 2000);
    assert.equal(parsed.lines[0]?.unitCostCents, 25050);
    assert.equal(parsed.lines[0]?.unitPriceCents, 32575);
    assert.equal(parsed.lines[0]?.taxBps, 2100);
    assert.equal(parsed.lines[0]?.shippingFlag, true);
  });

  it('rejects missing BOM-prefixed required CSV columns and reports exact column names', () => {
    const parsed = parseBoqCsv('\uFEFFline_id;description\nL-1;Item');
    assert.equal(parsed.lines.length, 0);
    const cols = parsed.errors.map((e) => e.column);
    assert.ok(cols.includes('clause_ref'));
    assert.ok(cols.includes('unit_cost'));
    assert.ok(cols.includes('unit_price'));
  });

  it('maps Spanish accented BoQ description tokens to unbracketed clause paragraphs', () => {
    const res = traceTender({
      caseId: 'es-accent-map',
      title: 'Accent Mapping',
      buyer: 'Municipio',
      jurisdiction: 'EU',
      referenceCode: 'ACC-1',
      currency: 'EUR',
      baseline: {
        id: 'ab',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: 'Sección 1: Acumulación\nBatería de litio sellada: cantidad 4, precio por unidad.',
      },
      addenda: [
        {
          id: 'aa',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A',
          issuedDate: '2027-02-02',
          text: 'Sección 1: Acumulación\nBateria de litio sellada: cantidad 6, precio por unidad.',
        },
      ],
      boqCsv: `codigo;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva
BAT-1;C-1.1;"Batería de litio sellada";unidad;4;1.000,00 €;1.300,00 €;21`,
    });
    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.findings.length, 1);
    assert.deepEqual(res.findings[0]?.linkedLineIds, ['BAT-1']);
    assert.equal(res.lines[0]?.revisedQtyMilli, 6000);
    assert.equal(res.lines[0]?.revisedCostCents, 600000);
  });

  it('keeps multi-level bracketed clause IDs like [LOT-1.2.3] verified end-to-end', () => {
    const res = traceTender({
      caseId: 'multi-level-id',
      title: 'Multi-level ID',
      buyer: 'Authority',
      jurisdiction: 'EU',
      referenceCode: 'ML-1',
      currency: 'EUR',
      baseline: {
        id: 'mb',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: '[LOT-1.2.3] Supply quantity 5, priced per unit.',
      },
      addenda: [
        {
          id: 'ma',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A',
          issuedDate: '2027-02-02',
          text: '[LOT-1.2.3] (modifica LOT-1.2.3) Supply quantity 8, priced per unit.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,LOT-1.2.3,Widget,unit,5,100.00,130.00,21`,
    });
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.equal(res.findings[0]?.clauseId, 'LOT-1.2.3');
    assert.equal(res.lines[0]?.revisedQtyMilli, 8000);
  });

  it('preserves valid sibling rows when one row in a Spanish CSV is malformed', () => {
    const csv =
      'codigo;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva\n' +
      'OK-1;C-1.1;Luminaria LED;unidad;10;100,00;130,00;21\n' +
      'BAD-1;C-1.2;Linea mala;unidad;10;12€34;130,00;21\n' +
      'OK-2;C-1.3;Cable armado;metro;20;12,50;16,00;21';
    const parsed = parseBoqCsv(csv);
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.errors.length, 1);
    assert.equal(parsed.errors[0]?.row, 3);
    assert.equal(parsed.errors[0]?.column, 'unit_cost');
  });

  it('ignores BOM-only and CRLF-only differences between baseline and addendum', () => {
    const res = traceTender({
      caseId: 'bom-crlf-noop',
      title: 'BOM CRLF',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'BC-1',
      currency: 'EUR',
      baseline: {
        id: 'bb',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: '\uFEFFSection 1: Scope\nPump unit priced per unit.\n',
      },
      addenda: [
        {
          id: 'ba',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A',
          issuedDate: '2027-02-02',
          text: 'Section 1: Scope\r\nPump unit priced per unit.\r\n',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
P-1,C-1.1,Pump unit,unit,2,500.00,650.00,0`,
    });
    assert.equal(res.findings.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
  });

  it('routes ambiguous plain-text deadline and bond changes to review without fabricating fees', () => {
    const res = traceTender({
      caseId: 'ambig-es-plain',
      title: 'Ambiguous ES',
      buyer: 'Ayuntamiento',
      jurisdiction: 'EU',
      referenceCode: 'AE-1',
      currency: 'EUR',
      baseline: {
        id: 'eb',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B',
        issuedDate: '2027-02-01',
        text: 'Sección 1: Garantías\nLa fianza de ejecución será del 5% del contrato durante 24 meses.',
      },
      addenda: [
        {
          id: 'ea',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A',
          issuedDate: '2027-02-02',
          text: 'Sección 1: Garantías\nLa fianza de ejecución será del 10% del contrato durante 60 meses, por confirmar según indicaciones.',
        },
      ],
      boqCsv: `codigo;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva
AV-1;C-3.1;"Fianza bancaria y garantía";lote;1;2.000,00;2.600,00;0`,
    });
    assert.equal(res.findings.length, 1);
    assert.equal(res.findings[0]?.changeType, 'warranty_or_bond');
    assert.equal(res.findings[0]?.status, 'needs_review');
    assert.equal(res.findings[0]?.proposedFlatFeeCents, null);
    assert.equal(res.lines[0]?.costDeltaCents, 0);
    assert.equal(res.lines[0]?.needsReview, true);
  });
});
