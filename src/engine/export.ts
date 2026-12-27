import { formatBps, formatCents, formatMultiplierLabel, formatQtyMilli, isValidPositiveRatio } from './money.ts';
import type { BoqLineAdjustment, CsvParseError, ReviewDecision, TraceResult } from './types.ts';

const ALLOWED_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);

function safeSeverityClass(raw: unknown): string {
  const normalized = String(raw ?? '').toLowerCase();
  return ALLOWED_SEVERITIES.has(normalized) ? normalized : 'medium';
}

function escapeNum(raw: unknown): string {
  const n = Number(raw);
  return Number.isFinite(n) ? escapeHtml(String(n)) : '0';
}

export function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      parsed.username === '' &&
      parsed.password === ''
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function isAllowedLoopbackServerUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('?') || trimmed.includes('#')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      parsed.username === '' &&
      parsed.password === '' &&
      (parsed.pathname === '' || parsed.pathname === '/') &&
      parsed.search === '' &&
      parsed.hash === ''
    );
  } catch {
    return false;
  }
}

export type ExportedReviewDecision = ReviewDecision & { stale?: boolean };
export type ExportedLineAdjustment = BoqLineAdjustment & { stale?: boolean };

export interface BidRevisionBriefPayload {
  schemaVersion: '1.0';
  tool: 'AddendumTrace';
  exportedAt: string;
  caseId: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: 'EUR' | 'USD';
  engineMode: TraceResult['integration']['engineMode'];
  summary: TraceResult['summary'] & {
    formatted: {
      baselineCost: string;
      revisedCost: string;
      costDelta: string;
      baselineBidExTax: string;
      revisedBidExTax: string;
      revisedBidIncTax: string;
      baselineMargin: string;
      revisedMargin: string;
      marginDrift: string;
      targetMargin: string;
      targetMarginBidExTax: string;
      targetMarginProfit: string;
      targetMarginDeltaVsBaselineBid: string;
    };
  };
  spanValidation: TraceResult['spanValidation'];
  csvErrors?: CsvParseError[];
  documents: TraceResult['documents'];
  findings: TraceResult['findings'];
  lines: TraceResult['lines'];
  standards: Array<Omit<TraceResult['standards'][number], 'url'> & { url: string | null }>;
  risks: TraceResult['risks'];
  reviewDecisions: Record<string, ExportedReviewDecision>;
  lineAdjustments?: Record<string, ExportedLineAdjustment>;
  integration: TraceResult['integration'];
}

export function buildBidRevisionBriefPayload(
  result: TraceResult,
  reviewDecisions: Record<string, ReviewDecision> = {},
  exportedAt = new Date().toISOString(),
  lineAdjustments: Record<string, BoqLineAdjustment> = {},
): BidRevisionBriefPayload {
  const c = result.currency;
  const annotatedDecisions: Record<string, ExportedReviewDecision> = {};
  for (const [id, dec] of Object.entries(reviewDecisions)) {
    const matched = result.findings.find((f) => f.findingId === id);
    annotatedDecisions[id] = matched?.decisionStale ? { ...dec, stale: true } : { ...dec };
  }
  const annotatedAdjustments: Record<string, ExportedLineAdjustment> = {};
  for (const [id, adj] of Object.entries(lineAdjustments)) {
    const matched = result.lines.find((l) => l.lineId === id);
    annotatedAdjustments[id] = matched?.adjustmentStale ? { ...adj, stale: true } : { ...adj };
  }

  return {
    schemaVersion: '1.0',
    tool: 'AddendumTrace',
    exportedAt,
    caseId: result.caseId,
    title: result.title,
    buyer: result.buyer,
    jurisdiction: result.jurisdiction,
    referenceCode: result.referenceCode,
    currency: c,
    engineMode: result.integration.engineMode,
    summary: {
      ...result.summary,
      formatted: {
        baselineCost: formatCents(result.summary.baselineCostCents, c),
        revisedCost: formatCents(result.summary.revisedCostCents, c),
        costDelta: formatCents(result.summary.costDeltaCents, c, true),
        baselineBidExTax: formatCents(result.summary.baselineBidExTaxCents, c),
        revisedBidExTax: formatCents(result.summary.revisedBidExTaxCents, c),
        revisedBidIncTax: formatCents(result.summary.revisedBidIncTaxCents, c),
        baselineMargin: formatCents(result.summary.baselineMarginCents, c),
        revisedMargin: formatCents(result.summary.revisedMarginCents, c),
        marginDrift: formatBps(result.summary.marginDriftBps, true),
        targetMargin: formatBps(result.summary.targetMarginBps),
        targetMarginBidExTax: formatCents(result.summary.targetMarginBidExTaxCents, c),
        targetMarginProfit: formatCents(result.summary.targetMarginProfitCents, c),
        targetMarginDeltaVsBaselineBid: formatCents(result.summary.targetMarginDeltaVsBaselineBidCents, c, true),
      },
    },
    spanValidation: result.spanValidation,
    csvErrors: result.csvErrors,
    documents: result.documents,
    findings: result.findings,
    lines: result.lines,
    standards: result.standards.map((std) => ({
      ...std,
      url: sanitizeExternalUrl(std.url),
    })),
    risks: result.risks,
    reviewDecisions: annotatedDecisions,
    lineAdjustments: annotatedAdjustments,
    integration: result.integration,
  };
}

export function renderBidRevisionBriefJson(payload: BidRevisionBriefPayload): string {
  return JSON.stringify(payload, null, 2);
}

export function renderBidRevisionBriefHtml(payload: BidRevisionBriefPayload): string {
  const c = payload.currency;

  const docRows = payload.documents
    .map(
      (doc) => `<tr>
        <td>${escapeHtml(doc.kind === 'baseline' ? 'Baseline RFP' : `Addendum ${escapeNum(doc.addendumSeq)}`)}</td>
        <td>${escapeHtml(String(doc.reference ?? ''))}</td>
        <td>${escapeHtml(String(doc.title ?? ''))}</td>
        <td>${escapeHtml(String(doc.issuedDate ?? ''))}</td>
        <td class="mono">${escapeHtml(String(doc.sha256 ?? '').slice(0, 16))}...</td>
        <td class="num">${escapeNum(doc.clauseCount)}</td>
      </tr>`,
    )
    .join('\n');

  const csvErrorBlock =
    payload.csvErrors && payload.csvErrors.length > 0
      ? `<section class="note"><h2>Schedule Validation Issues (${escapeNum(payload.csvErrors.length)})</h2><p><strong>INCOMPLETE:</strong> monetary totals are withheld or unreliable until schedule validation issues are resolved.</p><ul>${payload.csvErrors
          .map(
            (err) =>
              `<li>Row ${escapeNum(err.row)} (${escapeHtml(String(err.column ?? ''))}): ${escapeHtml(String(err.message ?? ''))}</li>`,
          )
          .join('')}</ul></section>`
      : '';

  const findingCards = payload.findings
    .map((f) => {
      const decision = payload.reviewDecisions[f.findingId];
      const sevClass = safeSeverityClass(f.severity);
      const chainList =
        f.chain.length > 1
          ? `<ul class="chain">${f.chain
              .map(
                (step) =>
                  `<li><strong>Add. ${escapeNum(step.addendumSeq)} (${escapeHtml(String(step.chainStatus ?? '').replace(/_/g, ' '))}):</strong> ${escapeHtml(String(step.oldValueLabel ?? ''))} to ${escapeHtml(String(step.newValueLabel ?? ''))} <span class="mono">[${escapeHtml(String(step.newSpan.documentId ?? ''))} L${escapeNum(step.newSpan.startLine)}-${escapeNum(step.newSpan.endLine)}, ${escapeNum(step.newSpan.start)}..${escapeNum(step.newSpan.end)}]</span></li>`,
              )
              .join('')}</ul>`
          : '';
      const reasons =
        f.reviewReasons.length > 0
          ? `<p class="note"><strong>Review notes:</strong> ${f.reviewReasons.map((r) => escapeHtml(String(r ?? ''))).join(' | ')}</p>`
          : '';
      const decisionBlock = decision
        ? decision.stale || f.decisionStale
          ? `<p class="note"><strong>Stale reviewer decision (ignored):</strong> ${escapeHtml(String(decision.status ?? '').replace(/_/g, ' '))}${decision.note ? ` (${escapeHtml(String(decision.note))})` : ''}. Source clause, currency, chain, or BoQ linkage changed.</p>`
          : `<p class="decision"><strong>Reviewer decision:</strong> ${escapeHtml(String(decision.status ?? '').replace(/_/g, ' '))}${decision.note ? ` (${escapeHtml(String(decision.note))})` : ''}</p>`
        : '';

      return `<article class="finding">
        <div class="finding-head">
          <span class="badge sev-${sevClass}">${escapeHtml(sevClass.toUpperCase())}</span>
          <strong>${escapeHtml(String(f.clauseId ?? ''))}</strong>
          <span class="type">${escapeHtml(String(f.changeType ?? '').replace(/_/g, ' '))}</span>
          <span class="status">${escapeHtml(String(f.status ?? '').replace(/_/g, ' '))}</span>
        </div>
        <p>${escapeHtml(String(f.summary ?? ''))}</p>
        <div class="quotes">
          <div class="quote old">
            <div class="qmeta">Baseline / Prior | ${escapeHtml(String(f.oldSpan.documentId ?? ''))} L${escapeNum(f.oldSpan.startLine)}-${escapeNum(f.oldSpan.endLine)} | u:${escapeNum(f.oldSpan.start)}..${escapeNum(f.oldSpan.end)} | ${escapeHtml(String(f.oldSpan.sha256 ?? '').slice(0, 12))}</div>
            <div>${escapeHtml(String(f.oldSpan.quote || '(no prior clause)'))}</div>
          </div>
          <div class="quote new">
            <div class="qmeta">Effective | ${escapeHtml(String(f.newSpan.documentId ?? ''))} L${escapeNum(f.newSpan.startLine)}-${escapeNum(f.newSpan.endLine)} | u:${escapeNum(f.newSpan.start)}..${escapeNum(f.newSpan.end)} | ${escapeHtml(String(f.newSpan.sha256 ?? '').slice(0, 12))}</div>
            <div>${escapeHtml(String(f.newSpan.quote ?? ''))}</div>
          </div>
        </div>
        ${chainList}
        <p class="links"><strong>Linked BoQ lines:</strong> ${escapeHtml(f.linkedLineIds.map((id) => String(id ?? '')).join(', ') || 'None mapped')}</p>
        ${reasons}
        ${decisionBlock}
      </article>`;
    })
    .join('\n');

  const lineRows = payload.lines
    .map((line) => {
      const multLabel = isValidPositiveRatio(line.appliedMultiplierRatio)
        ? escapeHtml(formatMultiplierLabel(line.appliedMultiplierRatio, line.appliedMultiplier))
        : escapeNum(line.appliedMultiplier);
      const staleAdjNote = line.adjustmentStale
        ? '<div class="note">Stale manual adjustment (ignored)</div>'
        : '';
      const overflowNote = line.calculationOverflow
        ? '<div class="unit-flag">Calculation overflow (safe integer limit exceeded)</div>'
        : '';
      return `<tr class="${line.affected ? 'affected' : ''}">
        <td class="mono">${escapeHtml(String(line.lineId ?? ''))}</td>
        <td>${escapeHtml(String(line.description ?? ''))}${line.unitFlipped ? `<div class="unit-flag">Unit flip: ${escapeHtml(String(line.baselineUnit ?? ''))} to ${escapeHtml(String(line.revisedUnit ?? ''))} (${multLabel}x)</div>` : ''}${staleAdjNote}${overflowNote}</td>
        <td class="num">${escapeHtml(formatQtyMilli(line.baselineQtyMilli))} to ${escapeHtml(formatQtyMilli(line.revisedQtyMilli))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.baselineCostCents, c))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.revisedCostCents, c))}</td>
        <td class="num ${!line.calculationOverflow && line.costDeltaCents > 0 ? 'neg' : !line.calculationOverflow && line.costDeltaCents < 0 ? 'pos' : ''}">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.costDeltaCents, c, true))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatBps(line.revisedMarginBps))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.targetMarginBidExTaxCents, c))}</td>
        <td>${escapeHtml(line.needsReview ? 'Needs review' : line.affected ? 'Impacted' : 'Unchanged')}</td>
      </tr>`;
    })
    .join('\n');

  const stdRows = payload.standards
    .map((std) => {
      const safeUrl = sanitizeExternalUrl(std.url);
      const urlCell = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" rel="noopener noreferrer">${escapeHtml(safeUrl)}</a>`
        : 'Not retrieved';
      return `<tr>
        <td class="mono">${escapeHtml(String(std.code ?? ''))}</td>
        <td>${escapeHtml(String(std.status ?? ''))}</td>
        <td>${escapeHtml(String(std.snippet ?? ''))}</td>
        <td>${urlCell}</td>
      </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';">
<title>Bid Revision Brief | ${escapeHtml(payload.referenceCode)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; background: #f7f5f0; color: #171c22; margin: 0; padding: 32px 20px; line-height: 1.5; }
  .sheet { max-width: 1080px; margin: 0 auto; background: #ffffff; border: 1px solid #d8d3c9; padding: 32px; }
  h1, h2 { margin: 0 0 10px; font-weight: 600; letter-spacing: -0.01em; }
  h1 { font-size: 28px; color: #154739; }
  h2 { font-size: 18px; border-bottom: 1px solid #d8d3c9; padding-bottom: 6px; margin-top: 28px; }
  .meta { font-family: system-ui, sans-serif; font-size: 13px; color: #4a5562; margin-bottom: 18px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin: 18px 0; font-family: system-ui, sans-serif; }
  .kpi { border: 1px solid #d8d3c9; padding: 12px; background: #fbfaf7; }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #4a5562; }
  .kpi-value { font-size: 19px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-family: system-ui, sans-serif; font-size: 12.5px; margin-top: 10px; }
  th, td { border: 1px solid #d8d3c9; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f1eee7; font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; }
  .neg { color: #9e2a2b; font-weight: 600; }
  .pos { color: #14532d; font-weight: 600; }
  .affected { background: #fdfaf3; }
  .unit-flag { font-size: 11px; color: #9e2a2b; font-weight: 600; margin-top: 2px; }
  .finding { border: 1px solid #d8d3c9; padding: 14px; margin: 12px 0; font-family: system-ui, sans-serif; font-size: 13px; }
  .finding-head { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 6px; }
  .badge { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 2px; }
  .sev-critical { background: #fbeeed; color: #9e2a2b; border: 1px solid #e6b8b5; }
  .sev-high { background: #fdf5e6; color: #9a5b08; border: 1px solid #ebd09e; }
  .sev-medium { background: #eef2f9; color: #2c4470; border: 1px solid #c3d0e6; }
  .sev-low { background: #edf7f0; color: #14532d; border: 1px solid #b6dec2; }
  .type, .status { font-size: 12px; color: #4a5562; background: #f1eee7; padding: 2px 6px; }
  .quotes { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px; margin: 8px 0; }
  .quote { border: 1px solid #d8d3c9; padding: 9px; font-size: 12.5px; }
  .quote.old { background: #fdf7f6; }
  .quote.new { background: #f4faf6; }
  .qmeta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: #4a5562; margin-bottom: 4px; }
  .chain { margin: 8px 0; padding-left: 18px; font-size: 12px; }
  .note { color: #7a4604; background: #fdf5e6; padding: 6px 8px; margin: 6px 0 0; font-size: 12px; }
  .decision { color: #154739; background: #edf7f0; padding: 6px 8px; margin: 6px 0 0; font-size: 12px; }
  .footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #d8d3c9; font-family: system-ui, sans-serif; font-size: 11.5px; color: #4a5562; }
</style>
</head>
<body>
<main class="sheet">
  <h1>Bid Revision Brief: ${escapeHtml(payload.title)}</h1>
  <div class="meta">
    Buyer: <strong>${escapeHtml(payload.buyer)}</strong> |
    Reference: <strong class="mono">${escapeHtml(payload.referenceCode)}</strong> |
    Jurisdiction: ${escapeHtml(payload.jurisdiction)} |
    Currency: ${escapeHtml(payload.currency)} |
    Engine: ${escapeHtml(payload.engineMode)} |
    Exported: ${escapeHtml(payload.exportedAt)}
  </div>
  <section class="kpis">
    <div class="kpi"><div class="kpi-label">Baseline Cost</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.baselineCost)}</div></div>
    <div class="kpi"><div class="kpi-label">Revised Cost</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.revisedCost)}</div></div>
    <div class="kpi"><div class="kpi-label">Net Cost Delta</div><div class="kpi-value ${payload.summary.costDeltaCents > 0 ? 'neg' : 'pos'}">${escapeHtml(payload.summary.formatted.costDelta)}</div></div>
    <div class="kpi"><div class="kpi-label">Margin Drift (Unrepriced)</div><div class="kpi-value ${payload.summary.marginDriftBps < 0 ? 'neg' : 'pos'}">${escapeHtml(payload.summary.formatted.marginDrift)}</div></div>
    <div class="kpi"><div class="kpi-label">Target Margin Bid (${escapeHtml(payload.summary.formatted.targetMargin)})</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.targetMarginBidExTax)}</div></div>
    <div class="kpi"><div class="kpi-label">Citation Span Gate</div><div class="kpi-value">${escapeNum(payload.spanValidation.validSpans)}/${escapeNum(payload.spanValidation.totalSpans)} exact</div></div>
  </section>

  ${csvErrorBlock}

  <h2>Source Document Digests</h2>
  <table>
    <thead><tr><th>Role</th><th>Reference</th><th>Title</th><th>Issued</th><th>SHA-256 Prefix</th><th class="num">Clauses</th></tr></thead>
    <tbody>${docRows}</tbody>
  </table>

  <h2>Clause Diff Findings and Citations</h2>
  ${findingCards || '<p class="meta">No clause amendments detected between baseline and addenda.</p>'}

  <h2>Bill of Quantities Recost Ledger</h2>
  <table>
    <thead><tr><th>Line</th><th>Description</th><th class="num">Qty</th><th class="num">Baseline Cost</th><th class="num">Revised Cost</th><th class="num">Cost Delta</th><th class="num">Rev. Margin</th><th class="num">Target Bid Ex-Tax</th><th>Status</th></tr></thead>
    <tbody>${lineRows}</tbody>
  </table>

  <h2>External Public Standard Verification</h2>
  <table>
    <thead><tr><th>Standard</th><th>Status</th><th>Evidence Note</th><th>Source URL</th></tr></thead>
    <tbody>${stdRows || '<tr><td colspan="4">No external standard codes detected.</td></tr>'}</tbody>
  </table>

  <div class="footer">
    Generated by AddendumTrace (MIT License, Wandersport). Self-contained static HTML export with strict Content Security Policy and zero scripts. Verify all needs_review items and external standards prior to bid submission.
  </div>
</main>
</body>
</html>`;
}
