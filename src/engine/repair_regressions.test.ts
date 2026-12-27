import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import { parseBoqCsv } from './csv.ts';
import { classifyClauseChange, extractExplicitFee, extractUnitSpec } from './diff.ts';
import { buildBidRevisionBriefPayload, renderBidRevisionBriefHtml } from './export.ts';
import { parseBoqJson } from './import.ts';
import {
  applyBpsCents,
  bidForTargetMarginCents,
  computeMarginBps,
  formatMultiplierLabel,
  lineAmountCents,
  lineAmountCentsByRatio,
} from './money.ts';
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

const CSV_HEADER =
  'line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes';

describe('rational pack-to-single and pack-to-pack unit flips', () => {
  it('computes exact rational pack-to-single costs without rounding to zero or understating', () => {
    for (const pack of [3, 12, 305, 750, 3000]) {
      const res = traceTender(
        {
          caseId: `pack-${pack}`,
          title: `Pack ${pack}`,
          buyer: 'Buyer',
          jurisdiction: 'EU',
          referenceCode: `P-${pack}`,
          currency: 'EUR',
          baseline: {
            id: 'b',
            kind: 'baseline',
            addendumSeq: 0,
            title: 'B',
            reference: 'B',
            issuedDate: '2027-01-01',
            text: `[C-1.1] Cat6 data cable supply quantity 10, priced per ${pack} m box.`,
          },
          addenda: [
            {
              id: 'a',
              kind: 'addendum',
              addendumSeq: 1,
              title: 'A',
              reference: 'A',
              issuedDate: '2027-01-02',
              text: `[C-1.1] (amends C-1.1) Cat6 data cable supply quantity 10, priced per meter.`,
            },
          ],
          boqCsv: `${CSV_HEADER}\nL-1,Cabling,C-1.1,"Cat6 data cable",box,10,${pack}000.00,${pack * 1300}.00,21,false,x`,
        },
        { nowIso: '2027-01-03T00:00:00Z' },
      );

      const line = res.lines[0]!;
      const finding = res.findings[0]!;
      assert.equal(finding.changeType, 'unit_flip');
      assert.deepEqual(finding.proposedMultiplierRatio, { numerator: 1, denominator: pack });
      assert.equal(line.revisedCostCents, 1000000);
      assert.deepEqual(line.appliedMultiplierRatio, { numerator: 1, denominator: pack });
      assert.equal(formatMultiplierLabel(line.appliedMultiplierRatio, line.appliedMultiplier), `1/${pack}`);
      assert.equal(finding.status, pack >= 10 ? 'needs_review' : 'auto_applied');
    }
  });

  it('computes exact pack-to-pack ratios and half-up rounding in lineAmountCents', () => {
    const cls = classifyClauseChange(
      'Cable supply quantity 10, priced per 3 m box.',
      'Cable supply quantity 10, priced per 7 m box.',
      false,
      'EUR',
    );
    assert.deepEqual(cls.multiplierRatio, { numerator: 7, denominator: 3 });
    assert.equal(lineAmountCentsByRatio(10000, 30000, cls.multiplierRatio!), 700000);
    assert.equal(lineAmountCents(1000, 100000, 1 / 3), 33333);
    assert.equal(lineAmountCents(1000, 100000, 1e-7), 0);
  });

  it('requires manual review for zero or oversized unrepresentable pack sizes', () => {
    assert.equal(extractUnitSpec('priced per 0-unit box')?.unrepresentable, true);
    assert.equal(extractUnitSpec('priced per 99999999999999999999 m box')?.unrepresentable, true);

    const cls = classifyClauseChange(
      'Cable priced per 99999999999999999999 m box.',
      'Cable priced per meter.',
      false,
      'EUR',
    );
    assert.equal(cls.changeType, 'unit_flip');
    assert.equal(cls.multiplierFactor, null);
    assert.equal(cls.multiplierRatio, null);
    assert.ok(cls.reviewReasons.some((r) => /safe integer/i.test(r)));
  });
});

describe('multi-line pricing and multi-clause conflict guards', () => {
  it('does not duplicate a single flat fee linked to multiple BoQ lines, even on accepted or overridden finding decisions', () => {
    const baseReq: TraceRequest = {
      caseId: 'multi-fee',
      title: 'Multi Fee',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'MF-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-2.1] ISO 9001 certification is optional for lot suppliers.',
      },
      addenda: [
        {
          id: 'a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'A',
          reference: 'A',
          issuedDate: '2027-01-02',
          text: '[C-2.1] (amends C-2.1) ISO 9001 certification is mandatory; include a fixed compliance audit fee of €3,500.00.',
        },
      ],
      boqCsv: `${CSV_HEADER}\nQ-1,Quality,C-2.1,"QA documentation",lot,1,1000.00,1300.00,21,false,x\nQ-2,Quality,C-2.1,"QA site inspections",lot,1,2000.00,2600.00,21,false,x`,
    };

    const res = traceTender(baseReq, { nowIso: '2027-01-03T00:00:00Z' });
    assert.equal(res.findings[0]?.status, 'needs_review');
    assert.equal(res.findings[0]?.proposedFlatFeeCents, 350000);
    assert.equal(res.summary.costDeltaCents, 0);
    assert.ok(res.lines.every((l) => l.additionalFeeCents === 0 && l.needsReview));

    const accepted = traceTender({
      ...baseReq,
      reviewDecisions: {
        'F-C-2.1': {
          findingId: 'F-C-2.1',
          status: 'accepted',
          note: 'Try accepting',
          decidedAt: '2027-01-03T00:00:00Z',
        },
      },
    });
    assert.equal(accepted.findings[0]?.status, 'needs_review');
    assert.equal(accepted.summary.costDeltaCents, 0);

    const overridden = traceTender({
      ...baseReq,
      reviewDecisions: {
        'F-C-2.1': {
          findingId: 'F-C-2.1',
          status: 'overridden',
          overrideFlatFeeCents: 400000,
          note: 'Finding-level override',
          decidedAt: '2027-01-03T00:00:00Z',
        },
      },
    });
    assert.equal(overridden.findings[0]?.status, 'needs_review');
    assert.equal(overridden.summary.costDeltaCents, 0);
    assert.ok(overridden.lines.every((l) => l.needsReview && l.costDeltaCents === 0));
  });

  it('does not blindly apply a single clause quantity or unit multiplier across multiple BoQ lines', () => {
    const qtyRes = traceTender({
      caseId: 'multi-qty',
      title: 'Multi Qty',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'MQ-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-1.2] Inverter cabinets: supply quantity 12 cabinets including mounting rails.',
      },
      addenda: [
        {
          id: 'a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'A',
          reference: 'A',
          issuedDate: '2027-01-02',
          text: '[C-1.2] (amends C-1.2) Inverter cabinets: supply quantity 14 cabinets including mounting rails.',
        },
      ],
      boqCsv: `${CSV_HEADER}\nI-1,Electrical,C-1.2,"Inverter cabinet supply",each,12,4000.00,5000.00,21,false,x\nI-2,Electrical,C-1.2,"Mounting rail kit (2 per cabinet)",each,24,50.00,70.00,21,false,x`,
    });
    assert.equal(qtyRes.findings[0]?.status, 'needs_review');
    assert.equal(qtyRes.lines[0]?.revisedQtyMilli, 12000);
    assert.equal(qtyRes.lines[1]?.revisedQtyMilli, 24000);
    assert.equal(qtyRes.summary.costDeltaCents, 0);

    const multRes = traceTender({
      caseId: 'multi-mult',
      title: 'Multi Mult',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'MM-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Feeder cable and lugs, priced per meter.',
      },
      addenda: [
        {
          id: 'a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'A',
          reference: 'A',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Feeder cable and lugs, priced per 50m roll.',
        },
      ],
      boqCsv: `${CSV_HEADER}\nM-1,Electrical,C-1.1,"Cable",meter,100,10.00,15.00,21,false,x\nM-2,Electrical,C-1.1,"Terminal lugs",each,20,5.00,8.00,21,false,x`,
    });
    assert.equal(multRes.findings[0]?.status, 'needs_review');
    assert.equal(multRes.lines[0]?.appliedMultiplier, 1);
    assert.equal(multRes.lines[1]?.appliedMultiplier, 1);
    assert.equal(multRes.summary.costDeltaCents, 0);
  });

  it('flags cross-clause pricing conflicts targeting the same single BoQ line without combining unrelated multiplier and quantity', () => {
    const res = traceTender({
      caseId: 'cross-clause',
      title: 'Cross Clause',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'CC-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Cable priced per meter.\n[C-1.2] Cabinets supply quantity 12 cabinets.',
      },
      addenda: [
        {
          id: 'a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'A',
          reference: 'A',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Cable priced per 50m roll.\n[C-1.2] (amends C-1.2) Cabinets supply quantity 14 cabinets.',
        },
      ],
      boqCsv: `${CSV_HEADER}\nBOQ-101,Electrical,"C-1.1;C-1.2","Cable",meter,400,18.50,24.00,21,false,x`,
    });
    const line = res.lines[0]!;
    assert.equal(line.needsReview, true);
    assert.equal(line.appliedMultiplier, 1);
    assert.equal(line.revisedQtyMilli, 400000);
    assert.equal(line.costDeltaCents, 0);
    assert.ok(line.appliedReasons.some((r) => /conflict/i.test(r)));
    assert.ok(res.findings.every((f) => f.status === 'needs_review'));
  });
});

describe('currency mismatch, stale decision/adjustment hashes, and safe integer bounds', () => {
  it('withholds explicit clause fees when fee currency differs from tender currency or baseline currency', () => {
    assert.deepEqual(extractExplicitFee('include fixed fee of €3,500.00.'), {
      cents: 350000,
      currency: 'EUR',
    });

    const req = { ...requestFromCase('eu-solar-microgrid'), currency: 'USD' as const };
    const res = traceTender(req);
    const c21 = res.findings.find((f) => f.clauseId === 'C-2.1')!;
    const boq201 = res.lines.find((l) => l.lineId === 'BOQ-201')!;
    assert.equal(c21.proposedFlatFeeCurrency, 'EUR');
    assert.equal(c21.status, 'needs_review');
    assert.ok(c21.reviewReasons.some((r) => /Currency mismatch/i.test(r)));
    assert.equal(boq201.additionalFeeCents, 0);
    assert.equal(boq201.needsReview, true);

    const mixedStep = classifyClauseChange(
      'Certification mandatory; include fixed fee of $1,000.00.',
      'Certification mandatory; include fixed fee of €2,000.00.',
      false,
      'EUR',
    );
    assert.equal(mixedStep.proposedFlatFeeCents, null);
    assert.ok(mixedStep.reviewReasons.some((r) => /Currency mismatch/i.test(r)));
  });

  it('invalidates stale reviewDecisions and lineAdjustments on relevant edits while preserving unaffected items', () => {
    const initialReq = requestFromCase('eu-solar-microgrid');
    const initial = traceTender(initialReq);
    const f11 = initial.findings.find((f) => f.findingId === 'F-C-1.1')!;
    const f21 = initial.findings.find((f) => f.findingId === 'F-C-2.1')!;
    const l102 = initial.lines.find((l) => l.lineId === 'BOQ-102')!;
    const l301 = initial.lines.find((l) => l.lineId === 'BOQ-301')!;

    const editedReq: TraceRequest = {
      ...initialReq,
      addenda: initialReq.addenda.map((doc) =>
        doc.id === 'add1-eu-solar'
          ? {
              ...doc,
              text: doc.text
                .replace('priced per 50m roll', 'priced per 100m roll')
                .replace('supply quantity 14 cabinets', 'supply quantity 18 cabinets'),
            }
          : doc,
      ),
      reviewDecisions: {
        'F-C-1.1': {
          findingId: 'F-C-1.1',
          status: 'no_impact',
          note: 'Old 50m assumption',
          decidedAt: '2027-01-01T00:00:00Z',
          basisHash: f11.sourceHash,
        },
        'F-C-2.1': {
          findingId: 'F-C-2.1',
          status: 'no_impact',
          note: 'Unaffected ISO cert already held',
          decidedAt: '2027-01-01T00:00:00Z',
          basisHash: f21.sourceHash,
        },
      },
      lineAdjustments: {
        'BOQ-102': {
          revisedQtyMilli: 20000,
          note: 'Old 14-cabinet quote',
          basisHash: l102.sourceHash,
        },
        'BOQ-301': {
          additionalFeeCents: 125000,
          note: 'Unaffected warranty quote',
          basisHash: l301.sourceHash,
        },
      },
    };

    const edited = traceTender(editedReq);
    const edF11 = edited.findings.find((f) => f.findingId === 'F-C-1.1')!;
    const edF21 = edited.findings.find((f) => f.findingId === 'F-C-2.1')!;
    const edL101 = edited.lines.find((l) => l.lineId === 'BOQ-101')!;
    const edL102 = edited.lines.find((l) => l.lineId === 'BOQ-102')!;
    const edL301 = edited.lines.find((l) => l.lineId === 'BOQ-301')!;

    assert.equal(edF11.decisionStale, true);
    assert.equal(edF11.status, 'needs_review');
    assert.equal(edL101.appliedMultiplier, 100);
    assert.equal(edL101.costDeltaCents, 73260000);

    assert.equal(edF21.decisionStale, undefined);
    assert.equal(edF21.status, 'no_impact');

    assert.equal(edL102.adjustmentStale, true);
    assert.equal(edL102.revisedQtyMilli, 18000);
    assert.equal(edL102.needsReview, true);

    assert.equal(edL301.adjustmentStale, undefined);
    assert.equal(edL301.additionalFeeCents, 125000);

    const payload = buildBidRevisionBriefPayload(
      edited,
      editedReq.reviewDecisions,
      '2027-01-03T00:00:00Z',
      editedReq.lineAdjustments,
    );
    assert.equal(payload.reviewDecisions['F-C-1.1']?.stale, true);
    assert.equal(payload.reviewDecisions['F-C-2.1']?.stale, undefined);
    assert.equal(payload.lineAdjustments?.['BOQ-102']?.stale, true);
    assert.equal(payload.lineAdjustments?.['BOQ-301']?.stale, undefined);
    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Stale reviewer decision \(ignored\)/);
    assert.match(html, /Stale manual adjustment \(ignored\)/);
  });

  it('rejects safe-integer overflows in CSV/JSON rows, unit-flip multiplication, rollups, and money helpers', () => {
    assert.throws(() => lineAmountCents(100000, 999999999999900, 1), /safe integer range/);
    assert.throws(() => applyBpsCents(5000000000000000, 50000), /safe integer range/);
    assert.throws(() => bidForTargetMarginCents(6000000000000000, 5000), /safe integer range/);
    assert.throws(() => computeMarginBps(1, 5000000000000000), /safe integer range/);

    const csvOverflow = parseBoqCsv(
      `${CSV_HEADER}\nCUST-101,Lighting,C-1.1,Big,unit,100,9999999999999.00,160.00,21,false,x`,
    );
    assert.equal(csvOverflow.lines.length, 0);
    assert.equal(csvOverflow.errors.length, 1);
    assert.equal(csvOverflow.errors[0]?.column, 'amount');

    const jsonOverflow = parseBoqJson(
      JSON.stringify([
        {
          line_id: 'J-BIG',
          description: 'Big',
          quantity: 100,
          unit_cost: '9999999999999,00',
          unit_price: '160,00',
          tax_percent: 21,
        },
      ]),
    );
    assert.equal(jsonOverflow.lines.length, 0);
    assert.equal(jsonOverflow.errors[0]?.column, 'amount');

    // Baseline fits safely, but 50x unit flip pushes revisedCost above Number.MAX_SAFE_INTEGER.
    const flipOverflow = traceTender({
      caseId: 'flip-ovf',
      title: 'Flip Overflow',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'FO-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Cable priced per meter.',
      },
      addenda: [
        {
          id: 'a',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'A',
          reference: 'A',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Cable priced per 50m roll.',
        },
      ],
      boqCsv: `${CSV_HEADER}\nOVF-1,Electrical,C-1.1,Cable,meter,10,500000000000.00,600000000000.00,0,false,x`,
    });
    assert.equal(flipOverflow.lines[0]?.calculationOverflow, true);
    assert.ok(flipOverflow.csvErrors.some((e) => /overflow|safe integer/i.test(e.message)));

    // Two valid lines whose combined baselineCost exceeds Number.MAX_SAFE_INTEGER.
    const rollupOverflow = traceTender({
      caseId: 'rollup-ovf',
      title: 'Rollup Overflow',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'RO-1',
      currency: 'EUR',
      baseline: {
        id: 'b',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'B',
        reference: 'B',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Standard clause.',
      },
      addenda: [],
      boqCsv: `${CSV_HEADER}\nR-1,A,C-9.1,Line 1,unit,1,50000000000000.00,50000000000000.00,0,false,x\nR-2,B,C-9.2,Line 2,unit,1,50000000000000.00,50000000000000.00,0,false,x`,
    });
    assert.ok(rollupOverflow.csvErrors.some((e) => e.column === 'summary'));
    assert.equal(rollupOverflow.summary.baselineCostCents, 0);
  });
});
