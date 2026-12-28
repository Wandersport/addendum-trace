import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCaseById } from './cases.ts';
import {
  buildBidRevisionBriefPayload,
  escapeHtml,
  renderBidRevisionBriefHtml,
  renderBidRevisionBriefJson,
  sanitizeExternalUrl,
  type BidRevisionBriefPayload,
} from './export.ts';
import { traceTender } from './tracer.ts';

describe('XSS-safe export brief and URL sanitization', () => {
  it('escapes HTML special characters', () => {
    assert.equal(
      escapeHtml(`<img src=x onerror="alert('xss')">&`),
      '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;',
    );
  });

  it('allows only credential-free http/https URLs without control characters', () => {
    assert.equal(sanitizeExternalUrl('https://standards.example/en-1'), 'https://standards.example/en-1');
    assert.equal(sanitizeExternalUrl('http://127.0.0.1:8787/health'), 'http://127.0.0.1:8787/health');
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeExternalUrl('JAVA\tSCRIPT:alert(1)'), null);
    assert.equal(sanitizeExternalUrl('ht\ttps://example.com'), null);
    assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeExternalUrl('vbscript:msgbox(1)'), null);
    assert.equal(sanitizeExternalUrl('file:///etc/passwd'), null);
    assert.equal(sanitizeExternalUrl('//evil.example/path'), null);
    assert.equal(sanitizeExternalUrl('https://user:pass@example.com/a'), null);
    assert.equal(sanitizeExternalUrl(''), null);
    assert.equal(sanitizeExternalUrl(null), null);
  });

  it('renders XSS-safe HTML brief with strict CSP and no injected scripts', () => {
    const def = getCaseById('eu-solar-microgrid');
    const xss = `<script>alert("pwn")</script>`;
    const result = traceTender(
      {
        caseId: def.id,
        title: `Tender ${xss}`,
        buyer: `Buyer ${xss}`,
        jurisdiction: def.jurisdiction,
        referenceCode: `REF-${xss}`,
        currency: def.currency,
        baseline: {
          ...def.baseline,
          text: `${def.baseline.text}\n[C-9.1] Baseline ${xss}.`,
        },
        addenda: [
          ...def.addenda,
          {
            id: 'add-xss',
            kind: 'addendum',
            addendumSeq: 3,
            title: `XSS Add ${xss}`,
            reference: `ADD-${xss}`,
            issuedDate: '2027-02-12',
            text: `[C-9.1] (amends C-9.1) Amended <img src=x onerror=alert(1)>.`,
          },
        ],
        boqCsv: def.boqCsv.replace('Port haulage, customs, and unloading', `Port ${xss}`),
        externalStandards: [
          {
            code: 'EN 62446-1:2016/A1:2018',
            status: 'retrieved_unverified',
            title: xss,
            url: 'javascript:alert(1)',
            fetchedAt: '2027-02-12T00:00:00Z',
            snippet: `Snippet ${xss}`,
            snippetSha256: 'deadbeef',
            clauseIds: ['C-2.2'],
            provider: 'tavily',
          },
        ],
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    const payload = buildBidRevisionBriefPayload(
      result,
      {
        'F-C-1.1': {
          findingId: 'F-C-1.1',
          status: 'accepted',
          note: xss,
          decidedAt: '2027-02-12T00:00:00Z',
        },
      },
      '2027-02-12T00:00:00Z',
    );
    assert.equal(payload.standards.find((s) => s.code === 'EN 62446-1:2016/A1:2018')?.url, null);

    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /default-src 'none'/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<img src=x/i);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.match(html, /&lt;script&gt;alert\(&quot;pwn&quot;\)&lt;\/script&gt;/);
    assert.match(html, /Not retrieved/);

    const parsedJson = JSON.parse(renderBidRevisionBriefJson(payload)) as typeof payload;
    assert.equal(parsedJson.schemaVersion, '1.0');
    assert.equal(parsedJson.summary.formatted.baselineCost, payload.summary.formatted.baselineCost);
    assert.equal(parsedJson.standards.find((s) => s.code === 'EN 62446-1:2016/A1:2018')?.url, null);
  });
});

describe('orphan staleness, multiplier labeling, risks, manual rationales, and HTML accessibility', () => {
  it('marks orphaned reviewDecisions and lineAdjustments stale in JSON and surfaces them in HTML', () => {
    const def = getCaseById('eu-solar-microgrid');
    const initial = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: { ...def.baseline },
      addenda: def.addenda.map((d) => ({ ...d })),
      boqCsv: def.boqCsv,
    });
    const c41 = initial.findings.find((f) => f.findingId === 'F-C-4.1')!;
    const boq401 = initial.lines.find((l) => l.lineId === 'BOQ-401')!;

    const trimmedBase = def.baseline.text.replace(/^.*\[FN-1\].*$/m, '').trim();
    const trimmedAdd1 = def.addenda[0]!.text.replace(/^.*\[FN-1\].*$/m, '').trim();
    const trimmedCsv = def.boqCsv
      .split('\n')
      .filter((row) => !row.startsWith('BOQ-401,'))
      .join('\n');

    const reviewDecisions = {
      'F-C-4.1': {
        findingId: 'F-C-4.1',
        status: 'accepted' as const,
        note: 'Accepted C-4.1 before removal',
        decidedAt: '2027-02-12T00:00:00Z',
        basisHash: c41.sourceHash,
      },
      'F-LEGACY-GONE': {
        findingId: 'F-LEGACY-GONE',
        status: 'deferred' as const,
        note: 'Legacy decision without basisHash',
        decidedAt: '2027-02-12T00:00:00Z',
      },
    };
    const lineAdjustments = {
      'BOQ-401': {
        multiplierFactor: 1,
        revisedQtyMilli: 1000,
        additionalFeeCents: 12345,
        excludeImpact: false,
        note: 'Manual adjustment on BOQ-401',
        basisHash: boq401.sourceHash,
      },
      'BOQ-LEGACY-GONE': {
        additionalFeeCents: 500,
        note: 'Orphan without basisHash <script>x</script>',
      },
    };

    const afterRemoval = traceTender(
      {
        caseId: def.id,
        title: def.title,
        buyer: def.buyer,
        jurisdiction: def.jurisdiction,
        referenceCode: def.referenceCode,
        currency: def.currency,
        baseline: { ...def.baseline, text: trimmedBase },
        addenda: def.addenda.map((d) =>
          d.id === 'add1-eu-solar' ? { ...d, text: trimmedAdd1 } : { ...d },
        ),
        boqCsv: trimmedCsv,
        reviewDecisions,
        lineAdjustments,
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    assert.equal(afterRemoval.findings.some((f) => f.findingId === 'F-C-4.1'), false);
    assert.equal(afterRemoval.lines.some((l) => l.lineId === 'BOQ-401'), false);

    const payload = buildBidRevisionBriefPayload(
      afterRemoval,
      reviewDecisions,
      '2027-02-12T00:00:00Z',
      lineAdjustments,
    );
    assert.equal(payload.reviewDecisions['F-C-4.1']?.stale, true);
    assert.equal(payload.reviewDecisions['F-LEGACY-GONE']?.stale, true);
    assert.equal(payload.lineAdjustments?.['BOQ-401']?.stale, true);
    assert.equal(payload.lineAdjustments?.['BOQ-LEGACY-GONE']?.stale, true);

    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Orphaned Decisions and Adjustments \(Ignored\)/);
    assert.match(html, /Accepted C-4\.1 before removal/);
    assert.match(html, /Manual adjustment on BOQ-401/);
    assert.match(html, /4 stale or orphaned record\(s\) ignored/);
    assert.match(html, /Orphan without basisHash &lt;script&gt;x&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script/i);
  });

  it('marks hash-mismatched decisions and adjustments stale even when omitted from traceTender call', () => {
    const def = getCaseById('eu-solar-microgrid');
    const result = traceTender(
      {
        caseId: def.id,
        title: def.title,
        buyer: def.buyer,
        jurisdiction: def.jurisdiction,
        referenceCode: def.referenceCode,
        currency: def.currency,
        baseline: { ...def.baseline },
        addenda: def.addenda.map((d) => ({ ...d })),
        boqCsv: def.boqCsv,
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    const payload = buildBidRevisionBriefPayload(
      result,
      {
        'F-C-1.1': {
          findingId: 'F-C-1.1',
          status: 'accepted',
          note: 'Stale finding rationale',
          decidedAt: '2027-02-12T00:00:00Z',
          basisHash: 'outdated-hash',
        },
      },
      '2027-02-12T00:00:00Z',
      {
        'BOQ-101': {
          additionalFeeCents: 9999,
          note: 'Stale line rationale',
          basisHash: 'outdated-line-hash',
        },
      },
    );

    assert.equal(payload.reviewDecisions['F-C-1.1']?.stale, true);
    assert.equal(payload.lineAdjustments?.['BOQ-101']?.stale, true);

    const html = renderBidRevisionBriefHtml(payload);
    assert.match(html, /Stale reviewer decision \(ignored\):.*Stale finding rationale/);
    assert.match(html, /STALE ADJ\./);
    assert.match(html, /Stale manual adjustment \(ignored\):.*Stale line rationale/);
  });

  it('does not mislabel reviewer override or manual adjustment multipliers as unit flips', () => {
    const def = getCaseById('eu-solar-microgrid');
    const overrideRes = traceTender(
      {
        caseId: def.id,
        title: def.title,
        buyer: def.buyer,
        jurisdiction: def.jurisdiction,
        referenceCode: def.referenceCode,
        currency: def.currency,
        baseline: { ...def.baseline },
        addenda: def.addenda.map((d) => ({ ...d })),
        boqCsv: def.boqCsv,
        reviewDecisions: {
          'F-C-1.1': {
            findingId: 'F-C-1.1',
            status: 'overridden',
            overrideMultiplierFactor: 10,
            note: 'Supplier confirmed 10m drums',
            decidedAt: '2027-02-12T00:00:00Z',
          },
          'F-C-1.2': {
            findingId: 'F-C-1.2',
            status: 'overridden',
            overrideMultiplierFactor: 1.25,
            overrideQtyMilli: 14000,
            overrideFlatFeeCents: 17555,
            note: 'Override C-1.2 check',
            decidedAt: '2027-02-12T00:00:00Z',
          },
        },
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    const boq101 = overrideRes.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(boq101.baselineUnit, 'meter');
    assert.equal(boq101.revisedUnit, 'meter');
    assert.equal(boq101.unitFlipped, false);
    assert.equal(boq101.appliedMultiplier, 10);

    const boq102 = overrideRes.lines.find((l) => l.lineId === 'BOQ-102')!;
    assert.equal(boq102.baselineUnit, 'cabinet');
    assert.equal(boq102.revisedUnit, 'cabinet');
    assert.equal(boq102.unitFlipped, false);
    assert.equal(boq102.appliedMultiplier, 1.25);

    const html = renderBidRevisionBriefHtml(
      buildBidRevisionBriefPayload(overrideRes, {}, '2027-02-12T00:00:00Z'),
    );
    assert.doesNotMatch(html, /Unit flip: cabinet to cabinet/);
    assert.doesNotMatch(html, /Unit flip: meter to meter/);
    assert.match(html, /Multiplier applied: 1\.25x/);
    assert.match(html, /Multiplier applied: 10x/);
    assert.match(html, /Additional fee: \+€175\.55/);

    // Manual adjustment multiplier cases: keep unitFlipped on unchanged flip multiplier, reset when changed or non-flip.
    const sameFlipMult = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: { ...def.baseline },
      addenda: def.addenda.map((d) => ({ ...d })),
      boqCsv: def.boqCsv,
      lineAdjustments: {
        'BOQ-101': { multiplierFactor: 50, additionalFeeCents: 1000, note: 'Keep 50x flip plus fee' },
        'BOQ-102': { multiplierFactor: 1.25, note: 'Manual surcharge only' },
      },
    });
    const l101Same = sameFlipMult.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(l101Same.unitFlipped, true);
    assert.equal(l101Same.revisedUnit, 'per 50m roll');
    const l102Manual = sameFlipMult.lines.find((l) => l.lineId === 'BOQ-102')!;
    assert.equal(l102Manual.unitFlipped, false);
    assert.equal(l102Manual.appliedMultiplier, 1.25);

    const resetFlipMult = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: { ...def.baseline },
      addenda: def.addenda.map((d) => ({ ...d })),
      boqCsv: def.boqCsv,
      lineAdjustments: {
        'BOQ-101': { multiplierFactor: 25, note: 'Custom 25x drum override' },
        'BOQ-302': { multiplierFactor: 1, note: 'Explicit 1x' },
      },
    });
    const l101Changed = resetFlipMult.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(l101Changed.unitFlipped, false);
    assert.equal(l101Changed.revisedUnit, 'meter');
    assert.equal(l101Changed.appliedMultiplier, 25);

    const cancelFlipMult = traceTender({
      caseId: def.id,
      title: def.title,
      buyer: def.buyer,
      jurisdiction: def.jurisdiction,
      referenceCode: def.referenceCode,
      currency: def.currency,
      baseline: { ...def.baseline },
      addenda: def.addenda.map((d) => ({ ...d })),
      boqCsv: def.boqCsv,
      lineAdjustments: {
        'BOQ-101': { multiplierFactor: 1, note: 'Cancel unit flip' },
      },
    });
    const l101Cancelled = cancelFlipMult.lines.find((l) => l.lineId === 'BOQ-101')!;
    assert.equal(l101Cancelled.unitFlipped, false);
    assert.equal(l101Cancelled.revisedUnit, 'meter');
    assert.equal(l101Cancelled.appliedMultiplier, 1);
  });

  it('renders executive summary, procurement risks, active manual rationales, and accessible table wrappers', () => {
    const def = getCaseById('eu-solar-microgrid');
    const adj = {
      'BOQ-101': {
        multiplierFactor: 1,
        revisedQtyMilli: 400000,
        additionalFeeCents: 8888,
        excludeImpact: true,
        note: 'QA manual <script>alert(1)</script> rationale',
      },
    };
    const result = traceTender(
      {
        caseId: def.id,
        title: def.title,
        buyer: def.buyer,
        jurisdiction: def.jurisdiction,
        referenceCode: def.referenceCode,
        currency: def.currency,
        baseline: { ...def.baseline },
        addenda: def.addenda.map((d) => ({ ...d })),
        boqCsv: def.boqCsv,
        lineAdjustments: adj,
      },
      { nowIso: '2027-02-12T00:00:00Z' },
    );

    const payload = buildBidRevisionBriefPayload(result, {}, '2027-02-12T00:00:00Z', adj);
    const html = renderBidRevisionBriefHtml(payload);

    assert.match(html, /id="exec-summary-heading">Executive Summary<\/h2>/);
    assert.match(html, /1 active manual line adjustment\(s\)/);
    assert.match(html, /<h2>Procurement Risk Register<\/h2>/);
    for (const risk of payload.risks) {
      assert.ok(html.includes(escapeHtml(risk.riskId)), `missing riskId ${risk.riskId}`);
    }
    assert.match(html, /ADJUSTED/);
    assert.match(html, /Additional fee: \+€88\.88/);
    assert.match(html, /automated clause impact excluded/);
    assert.match(html, /QA manual &lt;script&gt;alert\(1\)&lt;\/script&gt; rationale/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /Orphaned Decisions and Adjustments/);

    // Every table must sit inside a focusable scrollable region and every th must carry scope="col".
    const tableCount = (html.match(/<table>/g) ?? []).length;
    const regionCount = (
      html.match(/<div class="table-wrap" role="region" aria-label="[^"]+" tabindex="0">/g) ?? []
    ).length;
    assert.equal(tableCount, 4);
    assert.equal(regionCount, tableCount);
    const rawThCount = (html.match(/<th\b/g) ?? []).length;
    const scopedThCount = (html.match(/<th scope="col"/g) ?? []).length;
    assert.equal(scopedThCount, rawThCount);
    assert.match(html, /@media \(max-width: 640px\)/);
    assert.match(html, /overflow-x:\s*auto/);
    assert.doesNotMatch(html, /—/);

    // Verify csvErrors switches risk exposure to Unavailable and omitted lineAdjustments works cleanly.
    const incompletePayload: BidRevisionBriefPayload = {
      ...payload,
      lineAdjustments: undefined,
      csvErrors: [{ row: 2, column: 'unit_cost', message: 'Bad cost' }],
    };
    const incompleteHtml = renderBidRevisionBriefHtml(incompletePayload);
    assert.match(incompleteHtml, /INCOMPLETE:/);
    assert.match(incompleteHtml, /<td class="num ">Unavailable<\/td>/);
  });
});
