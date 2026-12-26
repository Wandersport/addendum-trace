import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyClauseChange,
  detectAmbiguityReasons,
  diffTokens,
  extractDurationLabel,
  extractExplicitFeeCents,
  extractPercentValue,
  extractQuantityValue,
  extractStandards,
  extractUnitSpec,
} from './diff.ts';
import { indexDocument, locateVerifiedQuoteSpan } from './parser.ts';

describe('diff classification and extractors', () => {
  it('extracts pack units and single units accurately', () => {
    assert.deepEqual(extractUnitSpec('priced per 50m roll'), {
      label: 'per 50m roll',
      packSize: 50,
      baseUnit: 'unit',
    });
    assert.deepEqual(extractUnitSpec('priced per pallet of 12 cassettes'), {
      label: 'per pallet of 12 cassettes',
      packSize: 12,
      baseUnit: 'cassettes',
    });
    assert.deepEqual(extractUnitSpec('priced per meter'), {
      label: 'per meter',
      packSize: 1,
      baseUnit: 'meter',
    });
    assert.equal(extractUnitSpec('fixed lump sum'), null);
    assert.deepEqual(extractUnitSpec('priced per 50-meter roll'), {
      label: 'per 50-meter roll',
      packSize: 50,
      baseUnit: 'unit',
    });
    assert.deepEqual(extractUnitSpec('priced per 10-unit box'), {
      label: 'per 10-unit box',
      packSize: 10,
      baseUnit: 'unit',
    });
    assert.deepEqual(extractUnitSpec('priced per 25-metre spool'), {
      label: 'per 25-metre spool',
      packSize: 25,
      baseUnit: 'unit',
    });
  });

  it('extracts multi-part technical standard codes including NIST SP revisions', () => {
    const codes = extractStandards(
      'Comply with NIST SP 800-82 Rev. 3, EN 62446-1:2016/A1:2018, ISO 9001, UL 508A, and AWWA C900.',
    );
    assert.deepEqual(codes, [
      'NIST SP 800-82 Rev. 3',
      'EN 62446-1:2016/A1:2018',
      'ISO 9001',
      'UL 508A',
      'AWWA C900',
    ]);
  });

  it('extracts quantities while ignoring durations and percentages', () => {
    assert.deepEqual(extractQuantityValue('furnish quantity 750 meters'), {
      raw: '750',
      qtyMilli: 750000,
      unitHint: 'meters',
    });
    assert.equal(extractQuantityValue('provide 12 months warranty'), null);
    assert.equal(extractQuantityValue('reserve 10%'), null);
    assert.equal(extractQuantityValue('furnish 160mm ducting'), null);
    assert.equal(extractQuantityValue('provide 316L stainless'), null);
    assert.equal(extractQuantityValue('supply 3x185mm2 cable'), null);
    assert.equal(extractQuantityValue('furnish 160 mm ducting'), null);
    assert.equal(extractQuantityValue('supply 50kVA cabinets'), null);
    assert.deepEqual(extractQuantityValue('supply quantity 400, priced per meter'), {
      raw: '400',
      qtyMilli: 400000,
      unitHint: '',
    });
    assert.deepEqual(extractQuantityValue('furnish 160mm ducting, quantity 750 meters'), {
      raw: '750',
      qtyMilli: 750000,
      unitHint: 'meters',
    });
    assert.deepEqual(extractQuantityValue('include 24 months warranty and supply quantity 14 cabinets'), {
      raw: '14',
      qtyMilli: 14000,
      unitHint: 'cabinets',
    });
  });

  it('extracts explicit fees, percentages, and durations', () => {
    assert.equal(extractExplicitFeeCents('fixed compliance audit fee of €3,500.00.'), 350000);
    assert.equal(extractExplicitFeeCents('include $4,200.50 surcharge for certification'), 420050);
    assert.equal(extractExplicitFeeCents('no monetary allowance listed'), null);
    assert.equal(extractExplicitFeeCents('waived €3,500.00 compliance audit fee'), null);
    assert.equal(extractExplicitFeeCents('no fixed compliance fee of €3,500.00 applies'), null);
    assert.equal(extractExplicitFeeCents('€3,500.00 audit fee is waived'), null);
    assert.equal(extractExplicitFeeCents('optional fixed fee of €1,200.00.'), null);
    assert.equal(extractExplicitFeeCents('Certification is no longer waived; include a fixed compliance audit fee of €3,500.00.'), 350000);
    assert.equal(extractExplicitFeeCents('Waived €1,000.00 audit fee; include fixed compliance fee of €2,500.00.'), 250000);
    assert.equal(extractPercentValue('performance bond of 15.5%'), 15.5);
    assert.equal(extractDurationLabel('within 14 calendar days'), '14 calendar days');
  });

  it('detects ambiguity phrases and freight review rules', () => {
    const reasons = detectAmbiguityReasons(
      'Deliver as directed TBD with crane offload at contractor\'s expense where applicable.',
      'freight_terms',
    );
    assert.ok(reasons.length >= 5);
    const plainFreight = detectAmbiguityReasons('DAP port berth.', 'freight_terms');
    assert.equal(plainFreight.length, 1);
    assert.match(plainFreight[0] ?? '', /Incoterms/);
  });

  it('classifies standard reference, warranty, deadline, and plain text amendments', () => {
    const std = classifyClauseChange(
      'Follow NIST SP 800-82 Rev. 2 guidance.',
      'Follow NIST SP 800-82 Rev. 3 guidance.',
      false,
    );
    assert.equal(std.changeType, 'standard_reference');

    const warranty = classifyClauseChange(
      'Performance bond is 10%.',
      'Performance bond is 15%.',
      false,
    );
    assert.equal(warranty.changeType, 'warranty_or_bond');

    const deadline = classifyClauseChange(
      'Schedule allows 16 weeks.',
      'Schedule allows 12 weeks.',
      false,
    );
    assert.equal(deadline.changeType, 'deadline_change');

    const text = classifyClauseChange('Use blue jacket.', 'Use black jacket.', false);
    assert.equal(text.changeType, 'text_amendment');
    assert.equal(text.severity, 'low');

    const combined = classifyClauseChange(
      'Supply quantity 400, priced per meter; fixed fee of €1,000.00.',
      'Supply quantity 500, priced per 50-meter roll; fixed fee of €2,500.00.',
      false,
    );
    assert.equal(combined.changeType, 'unit_flip');
    assert.equal(combined.multiplierFactor, 50);
    assert.equal(combined.proposedQtyMilli, 500000);
    assert.equal(combined.proposedFlatFeeCents, 150000);

    const sameFee = classifyClauseChange(
      'Provide certification; include €3,500.00 fixed fee.',
      'Provide certification in PDF format; include €3,500.00 fixed fee.',
      false,
    );
    assert.equal(sameFee.proposedFlatFeeCents, null);

    const reducedFee = classifyClauseChange(
      'Provide certification; include €3,500.00 fixed fee.',
      'Provide certification; include €1,500.00 fixed fee.',
      false,
    );
    assert.equal(reducedFee.proposedFlatFeeCents, null);
    assert.ok(reducedFee.reviewReasons.some((r) => /decreased/i.test(r)));

    const unicodeFreight = classifyClauseChange(
      'Delivery terms are DAP dockside València Port Berth 4; authority offloads.',
      'Delivery terms are DDP bonded yard València Port North Gate, crane offload required.',
      true,
    );
    assert.equal(unicodeFreight.oldValueLabel, 'DAP dockside València Port Berth 4');
    assert.equal(unicodeFreight.newValueLabel, 'DDP bonded yard València Port North Gate');

    const crlfSame = classifyClauseChange('Line one.\r\nLine two.', 'Line one.\nLine two.', false);
    assert.equal(crlfSame.newValueLabel, 'Unchanged wording');
    assert.deepEqual(diffTokens('Line one.\r\nLine two.', 'Line one.\nLine two.'), [
      { kind: 'equal', value: 'Line one.\nLine two.' },
    ]);
  });

  it('falls back cleanly for oversized diff inputs', () => {
    const bigA = Array.from({ length: 220 }, (_, i) => `old${i}`).join(' ');
    const bigB = Array.from({ length: 220 }, (_, i) => `new${i}`).join(' ');
    const tokens = diffTokens(bigA, bigB);
    assert.deepEqual(tokens, [
      { kind: 'delete', value: bigA },
      { kind: 'insert', value: bigB },
    ]);
  });

  it('parses all directive types in addendum documents', () => {
    const doc = indexDocument({
      id: 'dir-add',
      kind: 'addendum',
      addendumSeq: 2,
      title: 'Directives',
      reference: 'ADD-2',
      issuedDate: '2027-02-01',
      text: `# Section 1
[C-1.1] (amends C-1.1) Amended text.
[C-1.2] (supersedes Addendum 1 on C-1.2) Override text.
[C-1.3] (reverts Addendum 1 on C-1.3) Reverted text.
[C-1.4] (partially reverts Addendum 1 on C-1.4 regarding qty) Partial text.
[C-1.5] (new clause) Added clause.
[FN-1] (footnote ref: C-4.1) Footnote delivery clause.`,
    });
    assert.equal(doc.clauses.length, 6);
    assert.equal(doc.clauses[0]?.action, 'amend');
    assert.equal(doc.clauses[1]?.action, 'override');
    assert.equal(doc.clauses[2]?.action, 'revert');
    assert.equal(doc.clauses[3]?.action, 'partial_revert');
    assert.equal(doc.clauses[3]?.revertAttribute, 'qty');
    assert.equal(doc.clauses[4]?.action, 'add');
    assert.equal(doc.clauses[5]?.isFootnote, true);
  });

  it('indexes baseline footnote refs, unbracketed addendum text, accurate lineCount, and rejects empty spans', () => {
    const base = indexDocument({
      id: 'b-fn',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Base',
      reference: 'B1',
      issuedDate: '2027-01-01',
      text: '[FN-1] (footnote ref: C-4.1) DAP dockside València Port Berth 4.\n',
    });
    assert.equal(base.digest.lineCount, 1);
    assert.equal(base.clauses[0]?.clauseId, 'FN-1');
    assert.equal(base.clauses[0]?.targetClauseId, 'C-4.1');
    assert.equal(base.clauses[0]?.action, 'baseline');

    const crlfDoc = indexDocument({
      id: 'b-crlf',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'CRLF',
      reference: 'B2',
      issuedDate: '2027-01-01',
      text: 'Line 1\r\nLine 2\r\n',
    });
    assert.equal(crlfDoc.digest.lineCount, 2);

    const emptyDoc = indexDocument({
      id: 'b-empty',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Empty',
      reference: 'B3',
      issuedDate: '2027-01-01',
      text: '',
    });
    assert.equal(emptyDoc.digest.lineCount, 0);

    const freeAdd = indexDocument({
      id: 'a-free',
      kind: 'addendum',
      addendumSeq: 1,
      title: 'Add 1',
      reference: 'A1',
      issuedDate: '2027-01-02',
      text: '# Addendum 1\n\nAll junction boxes must be upgraded to marine-grade 316L stainless steel.\n',
    });
    assert.equal(freeAdd.clauses.length, 1);
    assert.equal(freeAdd.clauses[0]?.clauseId, 'FREE-1-1');
    assert.equal(freeAdd.clauses[0]?.isUnstructured, true);
    assert.equal(freeAdd.clauses[0]?.span.verified, true);

    const emptySpan = locateVerifiedQuoteSpan(base, '', 'C-1.1', 'AI Citation', 0, 0);
    assert.equal(emptySpan.verified, false);
  });
});
