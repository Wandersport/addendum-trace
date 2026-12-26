import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TENDER_CASES, getCaseById } from './cases.ts';
import { classifyClauseChange, diffTokens } from './diff.ts';
import { computeMarginBps } from './money.ts';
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

describe('tracer across all 3 demo cases', () => {
  it('traces eu-solar-microgrid with exact integer cents, 50x unit flip, chained partial revert, and verified spans', () => {
    const res = traceTender(requestFromCase('eu-solar-microgrid'), {
      nowIso: '2027-02-10T00:00:00Z',
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.ok(res.spanValidation.totalSpans > 0);
    assert.equal(res.spanValidation.validSpans, res.spanValidation.totalSpans);

    const cable = res.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(cable.unitFlipped, true);
    assert.equal(cable.appliedMultiplier, 50);
    assert.equal(cable.baselineCostCents, 740000);
    assert.equal(cable.revisedCostCents, 37000000);
    assert.equal(cable.costDeltaCents, 36260000);

    const audit = res.lines.find((l) => l.lineId === 'BOQ-201')!;
    assert.equal(audit.additionalFeeCents, 350000);

    const duct = res.lines.find((l) => l.lineId === 'BOQ-302')!;
    assert.equal(duct.baselineQtyMilli, 600000);
    assert.equal(duct.revisedQtyMilli, 750000);
    assert.equal(duct.revisedCostCents, 1065000);

    const ductFinding = res.findings.find((f) => f.clauseId === 'C-3.2')!;
    assert.equal(ductFinding.hasChainedOverride, true);
    assert.equal(ductFinding.chainStatus, 'partially_reverted');
    assert.equal(ductFinding.chain.length, 2);

    const fnFinding = res.findings.find((f) => f.clauseId === 'C-4.1')!;
    assert.equal(fnFinding.oldSpan.verified, true);
    assert.ok(fnFinding.oldSpan.quote.includes('[FN-1]'));
    assert.ok(fnFinding.oldSpan.startLine > 1);
    assert.equal(fnFinding.oldValueLabel, 'DAP dockside València Port Berth 4');
    assert.equal(fnFinding.newValueLabel, 'DDP bonded yard València Port North Gate');

    const stdFinding = res.findings.find((f) => f.clauseId === 'C-2.2')!;
    assert.equal(stdFinding.status, 'needs_review');

    assert.equal(res.summary.unitFlipCount, 1);
    assert.equal(res.summary.negatedMandateCount, 1);
    assert.equal(res.summary.freightTermCount, 1);
    assert.equal(res.summary.chainedOverrideCount, 1);
    assert.equal(res.summary.externalVerifiedCount, 0);
    assert.ok(res.standards.every((s) => s.status === 'external_unverified'));

    assert.equal(
      res.summary.baselineCostCents,
      res.lines.reduce((s, l) => s + l.baselineCostCents, 0),
    );
    assert.equal(
      res.summary.revisedCostCents,
      res.lines.reduce((s, l) => s + l.revisedCostCents, 0),
    );
    assert.equal(
      res.summary.marginDriftBps,
      computeMarginBps(res.summary.revisedBidExTaxCents, res.summary.revisedCostCents) -
        computeMarginBps(res.summary.baselineBidExTaxCents, res.summary.baselineCostCents),
    );
  });

  it('traces us-water-telemetry with 100x spool flip, UL 508A fee, and 3-addendum chain', () => {
    const res = traceTender(requestFromCase('us-water-telemetry'), {
      nowIso: '2027-02-12T00:00:00Z',
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);
    assert.equal(res.currency, 'USD');

    const conduit = res.lines.find((l) => l.lineId === 'US-101')!;
    assert.equal(conduit.appliedMultiplier, 100);
    assert.equal(conduit.baselineCostCents, 81000);
    assert.equal(conduit.revisedCostCents, 8100000);

    const rtu = res.lines.find((l) => l.lineId === 'US-102')!;
    assert.equal(rtu.baselineQtyMilli, 10000);
    assert.equal(rtu.revisedQtyMilli, 14000);

    const ul = res.lines.find((l) => l.lineId === 'US-201')!;
    assert.equal(ul.additionalFeeCents, 420000);

    const runtime = res.findings.find((f) => f.clauseId === 'C-3.1')!;
    assert.equal(runtime.changeType, 'deadline_change');
    assert.equal(runtime.status, 'needs_review');

    const sched = res.findings.find((f) => f.clauseId === 'C-3.2')!;
    assert.equal(sched.changeType, 'deadline_change');
    assert.equal(sched.oldValueLabel, '16 weeks');
    assert.equal(sched.newValueLabel, '12 weeks');
    assert.equal(sched.status, 'needs_review');

    const fnFinding = res.findings.find((f) => f.clauseId === 'C-4.1')!;
    assert.equal(fnFinding.oldSpan.verified, true);
    assert.ok(fnFinding.oldSpan.quote.includes('[FN-1]'));
    assert.ok(fnFinding.oldSpan.startLine > 1);

    assert.ok(res.standards.some((s) => s.code.includes('NIST SP 800-82 Rev. 3')));
    assert.equal(res.summary.externalVerifiedCount, 0);
  });

  it('traces eu-hospital-hvac with 12x pallet flip, bond change, and sterile freight footnote', () => {
    const res = traceTender(requestFromCase('eu-hospital-hvac'), {
      nowIso: '2027-02-15T00:00:00Z',
    });

    assert.equal(res.csvErrors.length, 0);
    assert.equal(res.spanValidation.invalidSpans, 0);

    const hepa = res.lines.find((l) => l.lineId === 'HOSP-101')!;
    assert.equal(hepa.appliedMultiplier, 12);
    assert.equal(hepa.baselineCostCents, 882000);
    assert.equal(hepa.revisedCostCents, 10584000);

    const spares = res.lines.find((l) => l.lineId === 'HOSP-102')!;
    assert.equal(spares.baselineQtyMilli, 20000);
    assert.equal(spares.revisedQtyMilli, 30000);

    const bond = res.findings.find((f) => f.clauseId === 'C-3.1')!;
    assert.equal(bond.changeType, 'warranty_or_bond');
    assert.equal(bond.oldValueLabel, '10%');
    assert.equal(bond.newValueLabel, '15%');
    assert.equal(bond.status, 'needs_review');

    const freight = res.findings.find((f) => f.clauseId === 'C-4.1')!;
    assert.equal(freight.changeType, 'freight_terms');
    assert.equal(freight.isFootnote, true);
    assert.equal(freight.status, 'needs_review');
    assert.equal(freight.oldSpan.verified, true);
    assert.ok(freight.oldSpan.quote.includes('[FN-1]'));
    assert.ok(freight.oldSpan.startLine > 1);

    assert.equal(res.summary.externalVerifiedCount, 0);
  });

  it('keeps offline_sample_fixture and retrieved_unverified distinct from verified_live', () => {
    const def = getCaseById('eu-solar-microgrid');
    const fixtureRes = traceTender({
      ...requestFromCase('eu-solar-microgrid'),
      useOfflineSampleFixtures: true,
      externalStandards: def.offlineStandardFixtures,
    });
    assert.equal(fixtureRes.summary.externalVerifiedCount, 0);
    assert.equal(
      fixtureRes.standards.find((s) => s.code === 'EN 62446-1:2016/A1:2018')?.status,
      'offline_sample_fixture',
    );
    assert.equal(
      fixtureRes.standards.find((s) => s.code === 'IEC 60502-2')?.status,
      'offline_sample_fixture',
    );
    assert.equal(
      fixtureRes.standards.find((s) => s.code === 'ISO 9001')?.status,
      'external_unverified',
    );
    assert.ok(fixtureRes.risks.some((r) => r.riskId === 'R-EXT-STDS'));

    const retrievedRes = traceTender({
      ...requestFromCase('eu-solar-microgrid'),
      externalStandards: [
        {
          code: 'EN 62446-1:2016/A1:2018',
          status: 'retrieved_unverified',
          title: 'Search snippet only',
          url: 'https://example.org/en-62446',
          fetchedAt: '2027-02-10T00:00:00Z',
          snippet: 'Snippet returned by search engine.',
          snippetSha256: 'abc123',
          clauseIds: ['C-2.2'],
          provider: 'tavily',
        },
      ],
    });
    assert.equal(retrievedRes.summary.externalVerifiedCount, 0);
    const stdRisk = retrievedRes.risks.find((r) => r.riskId === 'R-EXT-STDS');
    assert.ok(stdRisk);
    assert.match(stdRisk.detail, /retrieved_unverified/);
  });

  it('has deterministic metadata for all 4 cases with unique IDs', () => {
    assert.equal(TENDER_CASES.length, 4);
    assert.equal(new Set(TENDER_CASES.map((c) => c.id)).size, 4);
    assert.ok(TENDER_CASES.some((c) => c.id === 'es-municipal-energy-retrofit'));
  });
});

describe('genuine edits, override chains, decisions, and AI span gates', () => {
  it('recomputes digests, findings, and integer cents on genuine edits', () => {
    const req = requestFromCase('eu-solar-microgrid');
    const original = traceTender(req);

    const editedReq: TraceRequest = {
      ...req,
      addenda: req.addenda.map((doc) =>
        doc.id === 'add1-eu-solar'
          ? {
              ...doc,
              text: doc.text.replace('priced per 50m roll', 'priced per 25m roll'),
            }
          : doc,
      ),
    };
    const edited = traceTender(editedReq);

    assert.notEqual(
      edited.documents.find((d) => d.id === 'add1-eu-solar')?.sha256,
      original.documents.find((d) => d.id === 'add1-eu-solar')?.sha256,
    );
    const cable = edited.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(cable.appliedMultiplier, 25);
    assert.equal(cable.revisedCostCents, 18500000);
    assert.equal(edited.spanValidation.invalidSpans, 0);
  });

  it('handles out-of-order addenda identically and supports full revert chains without double counting', () => {
    const req = requestFromCase('us-water-telemetry');
    const ordered = traceTender(req, { nowIso: '2027-02-12T00:00:00Z' });
    const reversed = traceTender(
      { ...req, addenda: [...req.addenda].reverse() },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    assert.equal(reversed.summary.revisedCostCents, ordered.summary.revisedCostCents);
    assert.deepEqual(
      reversed.findings.map((f) => ({ id: f.findingId, chainStatus: f.chainStatus, len: f.chain.length })),
      ordered.findings.map((f) => ({ id: f.findingId, chainStatus: f.chainStatus, len: f.chain.length })),
    );

    const revertReq: TraceRequest = {
      caseId: 'revert-test',
      title: 'Full Revert Test',
      buyer: 'Test Buyer',
      jurisdiction: 'EU',
      referenceCode: 'REV-1',
      currency: 'EUR',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Supply quantity 100 units of sensor node.',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-05',
          text: '[C-1.1] (amends C-1.1) Supply quantity 250 units of sensor node.',
        },
        {
          id: 'a2',
          kind: 'addendum',
          addendumSeq: 2,
          title: 'Add 2',
          reference: 'A2',
          issuedDate: '2027-01-09',
          text: '[C-1.1] (reverts Addendum 1 on C-1.1) Supply quantity 100 units of sensor node.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Sensor node,unit,100,50.00,65.00,20`,
    };
    const reverted = traceTender(revertReq);
    assert.equal(reverted.findings.length, 1);
    assert.equal(reverted.findings[0]?.chainStatus, 'reverted');
    assert.equal(reverted.findings[0]?.chain[0]?.chainStatus, 'reverted');
    assert.equal(reverted.lines[0]?.costDeltaCents, 0);
    assert.equal(reverted.lines[0]?.revisedQtyMilli, 100000);
  });

  it('omits unchanged single-step addendum clauses', () => {
    const res = traceTender({
      caseId: 'noop-test',
      title: 'Noop',
      buyer: 'Buyer',
      jurisdiction: 'US',
      referenceCode: 'NOOP-1',
      currency: 'USD',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Supply quantity 10 units.',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Supply quantity 10 units.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Item,unit,10,10.00,15.00,0`,
    });
    assert.equal(res.findings.length, 0);
    assert.equal(res.summary.costDeltaCents, 0);
  });

  it('applies review decisions and manual line adjustments deterministically', () => {
    const req = requestFromCase('eu-solar-microgrid');
    const res = traceTender({
      ...req,
      reviewDecisions: {
        'F-C-1.1': {
          findingId: 'F-C-1.1',
          status: 'overridden',
          overrideMultiplierFactor: 10,
          overrideQtyMilli: 400000,
          overrideFlatFeeCents: 25000,
          note: 'Supplier confirmed 10m drums',
          decidedAt: '2027-02-10T01:00:00Z',
        },
        'F-C-2.1': {
          findingId: 'F-C-2.1',
          status: 'no_impact',
          note: 'Already certified',
          decidedAt: '2027-02-10T01:00:00Z',
        },
        'F-C-4.1': {
          findingId: 'F-C-4.1',
          status: 'deferred',
          note: 'Awaiting carrier quote',
          decidedAt: '2027-02-10T01:00:00Z',
        },
      },
      lineAdjustments: {
        'BOQ-102': {
          revisedQtyMilli: 15000,
          additionalFeeCents: 50000,
          note: 'Spare inverter allowance',
        },
      },
    });

    const cable = res.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(cable.appliedMultiplier, 10);
    assert.equal(cable.additionalFeeCents, 25000);
    assert.equal(cable.revisedCostCents, 7400000 + 25000);
    assert.equal(cable.needsReview, false);

    const audit = res.lines.find((l) => l.lineId === 'BOQ-201')!;
    assert.equal(audit.costDeltaCents, 0);

    const freight = res.lines.find((l) => l.lineId === 'BOQ-401')!;
    assert.equal(freight.needsReview, true);

    const inv = res.lines.find((l) => l.lineId === 'BOQ-102')!;
    assert.equal(inv.revisedQtyMilli, 15000);
    assert.equal(inv.additionalFeeCents, 50000);
  });

  it('quarantines fabricated AI finding quotes and never accepts AI-supplied pricing', () => {
    const req = requestFromCase('eu-solar-microgrid');
    const res = traceTender({
      ...req,
      externalAiFindings: [
        {
          clauseId: 'C-9.9',
          documentId: 'add1-eu-solar',
          addendumSeq: 1,
          changeType: 'text_amendment',
          oldQuote: '',
          newQuote: 'Confirm reel drum count prior to dispatch.',
          summary: 'Verified note from addendum 1.',
          confidence: 0.9,
          suggestedLineIds: ['BOQ-101', 'NO-SUCH-LINE'],
          modelTier: 'reasoning',
        },
        {
          clauseId: 'C-8.8',
          documentId: 'add1-eu-solar',
          addendumSeq: 1,
          changeType: 'quantity_change',
          oldQuote: '',
          newQuote: 'Fabricated quote that does not exist in document.',
          summary: 'Hallucinated clause.',
          confidence: 0.99,
          suggestedLineIds: ['BOQ-102'],
          modelTier: 'fast',
        },
      ],
    });

    const verified = res.findings.find((f) => f.clauseId === 'C-9.9')!;
    assert.equal(verified.source, 'nebius_token_factory');
    assert.equal(verified.newSpan.verified, true);
    assert.deepEqual(verified.linkedLineIds, ['BOQ-101']);
    assert.equal(verified.proposedFlatFeeCents, null);
    assert.equal(verified.proposedMultiplierFactor, null);

    const fabricated = res.findings.find((f) => f.clauseId === 'C-8.8')!;
    assert.equal(fabricated.newSpan.verified, false);
    assert.equal(fabricated.status, 'needs_review');
    assert.equal(fabricated.confidence, 0.25);
    assert.ok(res.spanValidation.invalidSpans >= 1);
    assert.ok(res.risks.some((r) => r.riskId === 'R-SPAN-INVALID'));
  });

  it('preserves diffTokens round-trip reconstruction and classifies core change types', () => {
    const oldText = 'Supply quantity 400 meters, priced per meter.';
    const newText = 'Supply quantity 400 meters, priced per 50m roll.';
    const tokens = diffTokens(oldText, newText);
    assert.equal(
      tokens.filter((t) => t.kind !== 'insert').map((t) => t.value).join(''),
      oldText,
    );
    assert.equal(
      tokens.filter((t) => t.kind !== 'delete').map((t) => t.value).join(''),
      newText,
    );

    const flip = classifyClauseChange(oldText, newText, false);
    assert.equal(flip.changeType, 'unit_flip');
    assert.equal(flip.multiplierFactor, 50);

    const mandate = classifyClauseChange(
      'ISO 9001 certification is optional.',
      'ISO 9001 certification is mandatory within 14 calendar days; include €2,000.00 fixed fee.',
      false,
    );
    assert.equal(mandate.changeType, 'negated_mandate');
    assert.equal(mandate.proposedFlatFeeCents, 200000);

    const freight = classifyClauseChange(
      'DAP dockside port.',
      'DDP bonded yard with crane offload as directed.',
      true,
    );
    assert.equal(freight.changeType, 'freight_terms');
    assert.ok(freight.reviewReasons.length >= 2);
  });

  it('flags unbracketed free text, unpriced text amendments, combined deltas, reverts, CRLF, and empty AI newQuote', () => {
    const req = requestFromCase('eu-solar-microgrid');
    const freeTextRes = traceTender({
      ...req,
      addenda: req.addenda.map((doc) =>
        doc.id === 'add2-eu-solar'
          ? {
              ...doc,
              text: `${doc.text}\n\nAll junction boxes must be upgraded to marine-grade 316L stainless steel with heated breather drains.`,
            }
          : doc,
      ),
    });
    const freeFinding = freeTextRes.findings.find((f) => f.clauseId.startsWith('FREE-2-'))!;
    assert.ok(freeFinding);
    assert.equal(freeFinding.status, 'needs_review');
    assert.equal(freeFinding.newSpan.verified, true);
    assert.equal(freeFinding.oldSpan.quote, '');
    assert.equal(freeFinding.oldSpan.verified, true);
    assert.equal(freeFinding.proposedQuantityMilli, null);
    assert.equal(freeFinding.proposedFlatFeeCents, null);
    assert.equal(freeTextRes.spanValidation.invalidSpans, 0);

    const plainEditRes = traceTender({
      caseId: 'plain-edit',
      title: 'Plain Edit',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'PE-1',
      currency: 'EUR',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Supply jacket in blue finish.',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Supply jacket in black finish.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Jacket,unit,10,50.00,65.00,20`,
    });
    assert.equal(plainEditRes.findings[0]?.status, 'needs_review');

    const comboAndFeeRes = traceTender({
      caseId: 'combo-fee',
      title: 'Combo Fee',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'CF-1',
      currency: 'EUR',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Supply quantity 10, priced per meter.\n[C-2.1] Certification required; include €1,000.00 fixed fee.',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Supply quantity 15, priced per 10-unit box; include €500.00 fixed fee.\n[C-2.1] (amends C-2.1) Certification required in PDF; include €1,000.00 fixed fee.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Cable,meter,10,20.00,25.00,0
L-2,C-2.1,Cert,lot,1,1000.00,1200.00,0`,
    });
    const l1 = comboAndFeeRes.lines.find((l) => l.lineId === 'L-1')!;
    assert.equal(l1.appliedMultiplier, 10);
    assert.equal(l1.revisedQtyMilli, 15000);
    assert.equal(l1.additionalFeeCents, 50000);
    assert.equal(l1.revisedCostCents, 300000 + 50000);
    assert.ok(l1.appliedReasons.some((r) => r.includes('quantity revised to 15.')));
    assert.ok(!l1.appliedReasons.some((r) => r.includes('quantity revised to per 10-unit box')));
    const l2 = comboAndFeeRes.lines.find((l) => l.lineId === 'L-2')!;
    assert.equal(l2.additionalFeeCents, 0);
    assert.equal(l2.revisedCostCents, 100000);

    const freightRevert = traceTender({
      caseId: 'freight-revert',
      title: 'Freight Revert',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'FR-1',
      currency: 'EUR',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[FN-1] (footnote ref: C-4.1) Delivery terms are DAP dockside València Port.',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-02',
          text: '[FN-1] (footnote ref: C-4.1) Delivery terms are DDP bonded yard València Port with crane offload.',
        },
        {
          id: 'a2',
          kind: 'addendum',
          addendumSeq: 2,
          title: 'Add 2',
          reference: 'A2',
          issuedDate: '2027-01-03',
          text: '[FN-1] (reverts Addendum 1 on C-4.1) Delivery terms are DAP dockside València Port.',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag
L-4,C-4.1,Freight,lot,1,500.00,650.00,0,true`,
    });
    assert.equal(freightRevert.findings[0]?.chainStatus, 'reverted');
    assert.equal(freightRevert.findings[0]?.changeType, 'text_amendment');
    assert.equal(freightRevert.findings[0]?.severity, 'low');
    assert.equal(freightRevert.findings[0]?.status, 'auto_applied');
    assert.ok(!freightRevert.findings[0]?.reviewReasons.some((r) => /Incoterms/i.test(r)));

    const crlfRes = traceTender({
      caseId: 'crlf-test',
      title: 'CRLF',
      buyer: 'Buyer',
      jurisdiction: 'EU',
      referenceCode: 'CL-1',
      currency: 'EUR',
      baseline: {
        id: 'b1',
        kind: 'baseline',
        addendumSeq: 0,
        title: 'Base',
        reference: 'B1',
        issuedDate: '2027-01-01',
        text: '[C-1.1] Supply 10 units.\nDelivery in two lots.\n',
      },
      addenda: [
        {
          id: 'a1',
          kind: 'addendum',
          addendumSeq: 1,
          title: 'Add 1',
          reference: 'A1',
          issuedDate: '2027-01-02',
          text: '[C-1.1] (amends C-1.1) Supply 10 units.\r\nDelivery in two lots.\r\n',
        },
      ],
      boqCsv: `line_id,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent
L-1,C-1.1,Item,unit,10,10.00,15.00,0`,
    });
    assert.equal(crlfRes.findings.length, 0);
    assert.equal(crlfRes.documents[0]?.lineCount, 2);
    assert.equal(crlfRes.documents[1]?.lineCount, 2);

    const emptyNewSpanRes = traceTender({
      ...req,
      externalAiFindings: [
        {
          clauseId: 'C-7.7',
          documentId: 'add1-eu-solar',
          addendumSeq: 1,
          changeType: 'text_amendment',
          oldQuote: '',
          newQuote: '',
          newStart: 0,
          newEnd: 0,
          summary: 'Empty quote must fail span validation.',
          confidence: 0.9,
          suggestedLineIds: ['BOQ-101'],
          modelTier: 'fast',
        },
      ],
    });
    const emptyAi = emptyNewSpanRes.findings.find((f) => f.clauseId === 'C-7.7')!;
    assert.equal(emptyAi.newSpan.verified, false);
    assert.equal(emptyAi.status, 'needs_review');
    assert.ok(emptyNewSpanRes.spanValidation.invalidSpans >= 1);
  });
});
