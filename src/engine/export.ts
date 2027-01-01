import {
  formatBps,
  formatCents,
  formatMarginLabel,
  formatMultiplierLabel,
  formatQtyMilli,
  isValidPositiveRatio,
} from './money.ts';
import type { BoqLineAdjustment, CsvParseError, CurrencyCode, ReviewDecision, TraceResult } from './types.ts';

const ALLOWED_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);

function safeSeverityClass(raw: unknown): string {
  const normalized = String(raw ?? '').toLowerCase();
  return ALLOWED_SEVERITIES.has(normalized) ? normalized : 'medium';
}

function escapeNum(raw: unknown): string {
  const n = Number(raw);
  return Number.isFinite(n) ? escapeHtml(String(n)) : '0';
}

function getOwnEntry<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record || !Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function formatSafeCents(raw: unknown, currency: CurrencyCode, showPlus = false): string {
  const n = Number(raw);
  return escapeHtml(formatCents(Number.isFinite(n) ? n : 0, currency, showPlus));
}

function formatAdjustmentParts(adj: ExportedLineAdjustment, currency: CurrencyCode): string[] {
  const parts: string[] = [];
  if (adj.multiplierFactor !== undefined) {
    const mult = isValidPositiveRatio(adj.multiplierRatio)
      ? escapeHtml(formatMultiplierLabel(adj.multiplierRatio, adj.multiplierFactor))
      : escapeNum(adj.multiplierFactor);
    parts.push(`mult ${mult}x`);
  }
  if (adj.revisedQtyMilli !== undefined) {
    const qty = Number(adj.revisedQtyMilli);
    if (Number.isFinite(qty)) {
      parts.push(`qty ${escapeHtml(formatQtyMilli(qty))}`);
    }
  }
  if (adj.additionalFeeCents !== undefined) {
    const fee = Number(adj.additionalFeeCents);
    if (Number.isFinite(fee)) {
      parts.push(`fee ${escapeHtml(formatCents(fee, currency))}`);
    }
  }
  if (adj.excludeImpact === true) {
    parts.push('automated clause impact excluded');
  }
  return parts;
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
      parsed.protocol === 'http:' &&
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
  const findingById = new Map(result.findings.map((f) => [f.findingId, f]));
  const lineById = new Map(result.lines.map((l) => [l.lineId, l]));

  const annotatedDecisions: Record<string, ExportedReviewDecision> = {};
  for (const [id, dec] of Object.entries(reviewDecisions)) {
    const matched = findingById.get(id);
    const hashMismatch =
      dec.basisHash !== undefined &&
      matched?.sourceHash !== undefined &&
      dec.basisHash !== matched.sourceHash;
    const isStale = !matched || Boolean(matched.decisionStale) || hashMismatch;
    annotatedDecisions[id] = isStale ? { ...dec, stale: true } : { ...dec };
  }
  const annotatedAdjustments: Record<string, ExportedLineAdjustment> = {};
  for (const [id, adj] of Object.entries(lineAdjustments)) {
    const matched = lineById.get(id);
    const hashMismatch =
      adj.basisHash !== undefined &&
      matched?.sourceHash !== undefined &&
      adj.basisHash !== matched.sourceHash;
    const isStale = !matched || Boolean(matched.adjustmentStale) || hashMismatch;
    annotatedAdjustments[id] = isStale ? { ...adj, stale: true } : { ...adj };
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
  const hasCsvErrors = Boolean(payload.csvErrors && payload.csvErrors.length > 0);
  const lineAdjustments = payload.lineAdjustments ?? {};
  const findingIds = new Set(payload.findings.map((f) => f.findingId));
  const lineIds = new Set(payload.lines.map((l) => l.lineId));

  const activeAdjustmentCount = payload.lines.filter((line) => {
    const adj = getOwnEntry(lineAdjustments, line.lineId);
    return Boolean(adj && !line.adjustmentStale && !adj.stale);
  }).length;
  const staleMatchedCount =
    payload.findings.filter((f) => {
      const dec = getOwnEntry(payload.reviewDecisions, f.findingId);
      return Boolean(dec && (dec.stale || f.decisionStale));
    }).length +
    payload.lines.filter((line) => {
      const adj = getOwnEntry(lineAdjustments, line.lineId);
      return Boolean(line.adjustmentStale || adj?.stale);
    }).length;
  const orphanedDecisions = Object.entries(payload.reviewDecisions).filter(([id]) => !findingIds.has(id));
  const orphanedAdjustments = Object.entries(lineAdjustments).filter(([id]) => !lineIds.has(id));
  const orphanedCount = orphanedDecisions.length + orphanedAdjustments.length;
  const reviewRequiredRisksCount = payload.risks.filter((r) => r.status === 'review_required').length;

  const execStatusBits = [
    `${escapeNum(payload.findings.length)} clause finding(s) (${escapeNum(payload.summary.needsReviewCount)} needs review, ${escapeNum(payload.summary.unitFlipCount)} unit flip, ${escapeNum(payload.summary.chainedOverrideCount)} chained)`,
    `${escapeNum(payload.risks.length)} risk(s) (${escapeNum(payload.summary.criticalCount)} critical, ${escapeNum(payload.summary.highCount)} high, ${escapeNum(reviewRequiredRisksCount)} review required)`,
    `${escapeNum(payload.spanValidation.validSpans)}/${escapeNum(payload.spanValidation.totalSpans)} citation spans exact`,
  ];
  if (activeAdjustmentCount > 0) {
    execStatusBits.push(`${escapeNum(activeAdjustmentCount)} active manual line adjustment(s)`);
  }
  if (staleMatchedCount > 0 || orphanedCount > 0) {
    execStatusBits.push(
      `${escapeNum(staleMatchedCount + orphanedCount)} stale or orphaned record(s) ignored`,
    );
  }
  const execSummaryHtml = hasCsvErrors
    ? `<section class="exec-summary" aria-labelledby="exec-summary-heading">
    <h2 id="exec-summary-heading">Executive Summary</h2>
    <p><strong>INCOMPLETE:</strong> Schedule validation reported ${escapeNum(payload.csvErrors!.length)} issue(s). Monetary totals are withheld until resolved. ${execStatusBits.join(' | ')}.</p>
  </section>`
    : `<section class="exec-summary" aria-labelledby="exec-summary-heading">
    <h2 id="exec-summary-heading">Executive Summary</h2>
    <p>Cost moves from <strong>${escapeHtml(payload.summary.formatted.baselineCost)}</strong> to <strong>${escapeHtml(payload.summary.formatted.revisedCost)}</strong> (<strong>${escapeHtml(payload.summary.formatted.costDelta)}</strong>), with unrepriced margin drift of <strong>${escapeHtml(payload.summary.formatted.marginDrift)}</strong> and a target-margin bid ex-tax of <strong>${escapeHtml(payload.summary.formatted.targetMarginBidExTax)}</strong> at ${escapeHtml(payload.summary.formatted.targetMargin)}. ${execStatusBits.join(' | ')}.</p>
  </section>`;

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

  const csvErrorBlock = hasCsvErrors
    ? `<section class="note"><h2>Schedule Validation Issues (${escapeNum(payload.csvErrors!.length)})</h2><p><strong>INCOMPLETE:</strong> monetary totals are withheld or unreliable until schedule validation issues are resolved.</p><ul>${payload.csvErrors!
        .map(
          (err) =>
            `<li>Row ${escapeNum(err.row)} (${escapeHtml(String(err.column ?? ''))}): ${escapeHtml(String(err.message ?? ''))}</li>`,
        )
        .join('')}</ul></section>`
    : '';

  const findingCards = payload.findings
    .map((f) => {
      const decision = getOwnEntry(payload.reviewDecisions, f.findingId);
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
      const adj = getOwnEntry(lineAdjustments, line.lineId);
      const isAdjStale = Boolean(line.adjustmentStale || adj?.stale);
      const multLabel = isValidPositiveRatio(line.appliedMultiplierRatio)
        ? escapeHtml(formatMultiplierLabel(line.appliedMultiplierRatio, line.appliedMultiplier))
        : escapeNum(line.appliedMultiplier);
      const numericMult = Number(line.appliedMultiplier);
      const unitOrMultFlag = line.unitFlipped
        ? `<div class="unit-flag">Unit flip: ${escapeHtml(String(line.baselineUnit ?? ''))} to ${escapeHtml(String(line.revisedUnit ?? ''))} (${multLabel}x)</div>`
        : Number.isFinite(numericMult) && numericMult !== 1
          ? `<div class="mult-flag">Multiplier applied: ${multLabel}x</div>`
          : '';
      const feeNum = Number(line.additionalFeeCents);
      const feeFlag =
        !line.calculationOverflow && Number.isFinite(feeNum) && feeNum > 0
          ? `<div class="fee-flag">Additional fee: ${escapeHtml(formatCents(feeNum, c, true))}</div>`
          : '';
      const lineBadge = adj
        ? isAdjStale
          ? '<div><span class="badge sev-high adj-badge">STALE ADJ.</span></div>'
          : '<div><span class="badge adj-badge">ADJUSTED</span></div>'
        : isAdjStale
          ? '<div><span class="badge sev-high adj-badge">STALE ADJ.</span></div>'
          : '';
      let adjNoteBlock = '';
      if (isAdjStale) {
        const parts = adj ? formatAdjustmentParts(adj, c) : [];
        const detail = parts.length > 0 ? ` ${parts.join(', ')}.` : '';
        const rationale = adj?.note ? ` Rationale: ${escapeHtml(String(adj.note))}` : '';
        adjNoteBlock = `<div class="note"><strong>Stale manual adjustment (ignored):</strong>${detail}${rationale}</div>`;
      } else if (adj) {
        const parts = formatAdjustmentParts(adj, c);
        const detail = parts.length > 0 ? ` ${parts.join(', ')}.` : '';
        const rationale = adj.note ? ` Rationale: ${escapeHtml(String(adj.note))}` : '';
        adjNoteBlock = `<div class="adj-note"><strong>Manual adjustment:</strong>${detail}${rationale}</div>`;
      }
      const overflowNote = line.calculationOverflow
        ? '<div class="unit-flag">Calculation overflow (safe integer limit exceeded)</div>'
        : '';
      const marginLabel = line.calculationOverflow
        ? { text: 'Overflow', status: 'zero_value' as const, isLoss: true }
        : formatMarginLabel(line.revisedMarginBps, line.revisedBidExTaxCents, line.revisedCostCents);
      return `<tr class="${line.affected ? 'affected' : ''}">
        <td class="mono">${escapeHtml(String(line.lineId ?? ''))}${lineBadge}</td>
        <td>${escapeHtml(String(line.description ?? ''))}${unitOrMultFlag}${feeFlag}${adjNoteBlock}${overflowNote}</td>
        <td class="num">${escapeHtml(formatQtyMilli(line.baselineQtyMilli))} to ${escapeHtml(formatQtyMilli(line.revisedQtyMilli))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.baselineCostCents, c))}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.revisedCostCents, c))}</td>
        <td class="num ${!line.calculationOverflow && line.costDeltaCents > 0 ? 'neg' : !line.calculationOverflow && line.costDeltaCents < 0 ? 'pos' : ''}">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.costDeltaCents, c, true))}</td>
        <td class="num${marginLabel.isLoss ? ' neg' : ''}">${escapeHtml(marginLabel.text)}</td>
        <td class="num">${line.calculationOverflow ? 'Overflow' : escapeHtml(formatCents(line.targetMarginBidExTaxCents, c))}</td>
        <td>${escapeHtml(line.needsReview ? 'Needs review' : line.affected ? 'Impacted' : 'Unchanged')}</td>
      </tr>`;
    })
    .join('\n');

  const riskRows = payload.risks
    .map((risk) => {
      const sevClass = safeSeverityClass(risk.severity);
      const expNum = Number(risk.financialExposureCents);
      const exposureText = hasCsvErrors
        ? 'Unavailable'
        : !Number.isFinite(expNum) || expNum === 0
          ? 'Unquantified'
          : formatSafeCents(expNum, c, true);
      const exposureClass =
        hasCsvErrors || !Number.isFinite(expNum)
          ? ''
          : expNum > 0
            ? 'neg'
            : expNum < 0
              ? 'pos'
              : '';
      const statusStr = String(risk.status ?? 'open');
      const statusClass =
        statusStr === 'review_required'
          ? 'sev-high'
          : statusStr === 'mitigated'
            ? 'sev-low'
            : 'sev-medium';
      return `<tr>
        <td><span class="badge sev-${sevClass}">${escapeHtml(sevClass.toUpperCase())}</span></td>
        <td class="mono">${escapeHtml(String(risk.riskId ?? ''))}</td>
        <td><strong>${escapeHtml(String(risk.title ?? ''))}</strong><div class="risk-detail">${escapeHtml(String(risk.detail ?? ''))}</div></td>
        <td class="mono">${escapeHtml(String(risk.clauseId ?? ''))}</td>
        <td class="mono">${escapeHtml(risk.linkedLineIds.map((id) => String(id ?? '')).join(', ') || 'None')}</td>
        <td class="num ${exposureClass}">${exposureText}</td>
        <td><span class="badge ${statusClass}">${escapeHtml(statusStr.replace(/_/g, ' '))}</span></td>
      </tr>`;
    })
    .join('\n');

  const orphanRows = [
    ...orphanedDecisions.map(([id, dec]) => {
      const status = escapeHtml(String(dec.status ?? '').replace(/_/g, ' '));
      const note = dec.note ? escapeHtml(String(dec.note)) : 'No note recorded';
      return `<tr>
        <td>Reviewer decision</td>
        <td class="mono">${escapeHtml(id)}</td>
        <td>${status} (stale)</td>
        <td>${note}</td>
        <td>Finding absent from active trace; decision ignored.</td>
      </tr>`;
    }),
    ...orphanedAdjustments.map(([id, adj]) => {
      const parts = formatAdjustmentParts(adj, c);
      const values = parts.length > 0 ? `${parts.join(', ')} (stale)` : 'stale';
      const note = adj.note ? escapeHtml(String(adj.note)) : 'No rationale recorded';
      return `<tr>
        <td>Line adjustment</td>
        <td class="mono">${escapeHtml(id)}</td>
        <td>${values}</td>
        <td>${note}</td>
        <td>BoQ line absent from active schedule; adjustment ignored.</td>
      </tr>`;
    }),
  ].join('\n');

  const orphanSection =
    orphanRows.length > 0
      ? `<h2>Orphaned Decisions and Adjustments (Ignored)</h2>
  <p class="note">These prior records are preserved in JSON with <span class="mono">stale: true</span> for audit continuity, but they were not applied because the referenced finding or BoQ line is no longer present in the active trace.</p>
  <div class="table-wrap" role="region" aria-label="Orphaned decisions and adjustments table" tabindex="0">
    <table>
      <thead><tr><th scope="col">Type</th><th scope="col">Target ID</th><th scope="col">Recorded Values</th><th scope="col">Note / Rationale</th><th scope="col">Audit Status</th></tr></thead>
      <tbody>${orphanRows}</tbody>
    </table>
  </div>`
      : '';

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
  *, *::before, *::after { box-sizing: border-box; }
  body { font-family: Georgia, "Times New Roman", serif; background: #f7f5f0; color: #171c22; margin: 0; padding: 32px 20px; line-height: 1.5; }
  .sheet { max-width: 1080px; width: 100%; margin: 0 auto; background: #ffffff; border: 1px solid #d8d3c9; padding: 32px; }
  h1, h2 { margin: 0 0 10px; font-weight: 600; letter-spacing: -0.01em; }
  h1 { font-size: 28px; color: #154739; overflow-wrap: anywhere; }
  h2 { font-size: 18px; border-bottom: 1px solid #d8d3c9; padding-bottom: 6px; margin-top: 28px; }
  .meta { font-family: system-ui, sans-serif; font-size: 13px; color: #4a5562; margin-bottom: 18px; overflow-wrap: anywhere; }
  .exec-summary { font-family: system-ui, sans-serif; font-size: 13.5px; background: #fbfaf7; border: 1px solid #d8d3c9; border-left: 4px solid #154739; padding: 12px 16px; margin: 14px 0 18px; }
  .exec-summary h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: none; padding-bottom: 0; margin: 0 0 6px; color: #154739; }
  .exec-summary p { margin: 0; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(165px, 100%), 1fr)); gap: 12px; margin: 18px 0; font-family: system-ui, sans-serif; }
  .kpi { min-width: 0; border: 1px solid #d8d3c9; padding: 12px; background: #fbfaf7; }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #4a5562; }
  .kpi-value { font-size: 19px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .table-wrap { width: 100%; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; margin-top: 10px; border: 1px solid #d8d3c9; }
  .table-wrap:focus-visible { outline: 2px solid #154739; outline-offset: 2px; }
  table { width: 100%; border-collapse: collapse; font-family: system-ui, sans-serif; font-size: 12.5px; margin-top: 0; border-style: hidden; }
  th, td { border: 1px solid #d8d3c9; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f1eee7; font-weight: 600; }
  td a { overflow-wrap: anywhere; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; overflow-wrap: anywhere; }
  .neg { color: #9e2a2b; font-weight: 600; }
  .pos { color: #14532d; font-weight: 600; }
  .affected { background: #fdfaf3; }
  .unit-flag { font-size: 11px; color: #9e2a2b; font-weight: 600; margin-top: 2px; }
  .mult-flag { font-size: 11px; color: #2c4470; font-weight: 600; margin-top: 2px; }
  .fee-flag { font-size: 11px; color: #154739; font-weight: 600; margin-top: 2px; }
  .risk-detail { font-size: 12px; color: #4a5562; margin-top: 2px; overflow-wrap: anywhere; }
  .finding { min-width: 0; border: 1px solid #d8d3c9; padding: 14px; margin: 12px 0; font-family: system-ui, sans-serif; font-size: 13px; overflow-wrap: anywhere; }
  .finding-head { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 6px; }
  .badge { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 2px; }
  .adj-badge { margin-top: 4px; background: #eef2f9; color: #2c4470; border: 1px solid #c3d0e6; font-size: 10px; padding: 1px 5px; }
  .sev-critical { background: #fbeeed; color: #9e2a2b; border: 1px solid #e6b8b5; }
  .sev-high { background: #fdf5e6; color: #9a5b08; border: 1px solid #ebd09e; }
  .sev-medium { background: #eef2f9; color: #2c4470; border: 1px solid #c3d0e6; }
  .sev-low { background: #edf7f0; color: #14532d; border: 1px solid #b6dec2; }
  .type, .status { font-size: 12px; color: #4a5562; background: #f1eee7; padding: 2px 6px; }
  .quotes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 10px; margin: 8px 0; }
  .quote { min-width: 0; border: 1px solid #d8d3c9; padding: 9px; font-size: 12.5px; overflow-wrap: anywhere; }
  .quote.old { background: #fdf7f6; }
  .quote.new { background: #f4faf6; }
  .qmeta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: #4a5562; margin-bottom: 4px; overflow-wrap: anywhere; }
  .chain { margin: 8px 0; padding-left: 18px; font-size: 12px; overflow-wrap: anywhere; }
  .note { color: #7a4604; background: #fdf5e6; padding: 6px 8px; margin: 6px 0 0; font-size: 12px; overflow-wrap: anywhere; }
  .adj-note { color: #154739; background: #edf7f0; border-left: 3px solid #154739; padding: 5px 8px; margin: 6px 0 0; font-size: 11.5px; overflow-wrap: anywhere; }
  .decision { color: #154739; background: #edf7f0; padding: 6px 8px; margin: 6px 0 0; font-size: 12px; overflow-wrap: anywhere; }
  .footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #d8d3c9; font-family: system-ui, sans-serif; font-size: 11.5px; color: #4a5562; overflow-wrap: anywhere; }
  @media (max-width: 640px) {
    body { padding: 12px 8px; }
    .sheet { padding: 16px 14px; }
    h1 { font-size: 22px; }
    .quotes { grid-template-columns: 1fr; }
    .kpis { grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr)); }
  }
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
  ${execSummaryHtml}
  <section class="kpis" aria-label="Key financial metrics">
    <div class="kpi"><div class="kpi-label">Baseline Cost</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.baselineCost)}</div></div>
    <div class="kpi"><div class="kpi-label">Revised Cost</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.revisedCost)}</div></div>
    <div class="kpi"><div class="kpi-label">Net Cost Delta</div><div class="kpi-value ${payload.summary.costDeltaCents > 0 ? 'neg' : 'pos'}">${escapeHtml(payload.summary.formatted.costDelta)}</div></div>
    <div class="kpi"><div class="kpi-label">Margin Drift (Unrepriced)</div><div class="kpi-value ${payload.summary.marginDriftBps < 0 ? 'neg' : 'pos'}">${escapeHtml(payload.summary.formatted.marginDrift)}</div></div>
    <div class="kpi"><div class="kpi-label">Target Margin Bid (${escapeHtml(payload.summary.formatted.targetMargin)})</div><div class="kpi-value">${escapeHtml(payload.summary.formatted.targetMarginBidExTax)}</div></div>
    <div class="kpi"><div class="kpi-label">Citation Span Gate</div><div class="kpi-value">${escapeNum(payload.spanValidation.validSpans)}/${escapeNum(payload.spanValidation.totalSpans)} exact</div></div>
  </section>

  ${csvErrorBlock}

  <h2>Source Document Digests</h2>
  <div class="table-wrap" role="region" aria-label="Source document digests table" tabindex="0">
    <table>
      <thead><tr><th scope="col">Role</th><th scope="col">Reference</th><th scope="col">Title</th><th scope="col">Issued</th><th scope="col">SHA-256 Prefix</th><th scope="col" class="num">Clauses</th></tr></thead>
      <tbody>${docRows}</tbody>
    </table>
  </div>

  <h2>Clause Diff Findings and Citations</h2>
  ${findingCards || '<p class="meta">No clause amendments detected between baseline and addenda.</p>'}

  <h2>Bill of Quantities Recost Ledger</h2>
  <div class="table-wrap" role="region" aria-label="Bill of Quantities recost ledger table" tabindex="0">
    <table>
      <thead><tr><th scope="col">Line</th><th scope="col">Description</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Baseline Cost</th><th scope="col" class="num">Revised Cost</th><th scope="col" class="num">Cost Delta</th><th scope="col" class="num">Rev. Margin</th><th scope="col" class="num">Target Bid Ex-Tax</th><th scope="col">Status</th></tr></thead>
      <tbody>${lineRows}</tbody>
    </table>
  </div>

  <h2>Procurement Risk Register</h2>
  <div class="table-wrap" role="region" aria-label="Procurement risk register table" tabindex="0">
    <table>
      <thead><tr><th scope="col">Severity</th><th scope="col">Risk ID</th><th scope="col">Title and Detail</th><th scope="col">Clause</th><th scope="col">BoQ Lines</th><th scope="col" class="num">Exposure</th><th scope="col">Status</th></tr></thead>
      <tbody>${riskRows || '<tr><td colspan="7">No risks recorded.</td></tr>'}</tbody>
    </table>
  </div>

  ${orphanSection}

  <h2>External Public Standard Verification</h2>
  <div class="table-wrap" role="region" aria-label="External public standard verification table" tabindex="0">
    <table>
      <thead><tr><th scope="col">Standard</th><th scope="col">Status</th><th scope="col">Evidence Note</th><th scope="col">Source URL</th></tr></thead>
      <tbody>${stdRows || '<tr><td colspan="4">No external standard codes detected.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="footer">
    Generated by AddendumTrace (MIT License, Wandersport). Self-contained static HTML export with strict Content Security Policy and zero scripts. Verify all needs_review items and external standards prior to bid submission.
  </div>
</main>
</body>
</html>`;
}
