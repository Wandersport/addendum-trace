import { parseBoqCsv } from './csv.ts';
import { classifyClauseChange, diffTokens, extractStandards, normalizeNewlines } from './diff.ts';
import {
  applyBpsCents,
  bidForTargetMarginCents,
  computeMarginBps,
  formatQtyMilli,
  lineAmountCents,
} from './money.ts';
import { indexDocument, locateVerifiedQuoteSpan } from './parser.ts';
import type { IndexedDocument, ParsedClause } from './parser.ts';
import { verifyUnicodeSpan } from './sha256.ts';
import type {
  BoqLineInput,
  ClauseChangeStep,
  ClauseFinding,
  ExternalAiFindingInput,
  ExternalStandardEvidence,
  IntegrationReport,
  RecostLineResult,
  RiskItem,
  SeverityLevel,
  SpanValidationReport,
  TraceRequest,
  TraceResult,
} from './types.ts';

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function maxSeverity(a: SeverityLevel | null, b: SeverityLevel): SeverityLevel {
  if (!a) {
    return b;
  }
  return SEVERITY_RANK[b] > SEVERITY_RANK[a] ? b : a;
}

function matchBoqLines(
  clauseId: string,
  targetClauseId: string,
  changeType: ClauseFinding['changeType'],
  isFootnote: boolean,
  clauseText: string,
  boqLines: BoqLineInput[],
): string[] {
  const direct = boqLines.filter((line) => {
    const refs = line.clauseRef
      .split(/[;,|\s]+/)
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean);
    return refs.includes(targetClauseId.toUpperCase()) || refs.includes(clauseId.toUpperCase());
  });
  if (direct.length > 0) {
    return direct.map((line) => line.lineId);
  }

  if (changeType === 'freight_terms' || isFootnote) {
    const shipping = boqLines.filter(
      (line) =>
        line.shippingFlag ||
        /\b(freight|shipping|delivery|logistics|transport|crane)\b/i.test(
          `${line.category} ${line.description}`,
        ),
    );
    if (shipping.length > 0) {
      return shipping.map((line) => line.lineId);
    }
  }

  const lower = clauseText.toLowerCase();
  const keywordHits = boqLines.filter((line) => {
    const tokens = line.description
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((tok) => tok.length >= 5);
    return tokens.some((tok) => lower.includes(tok));
  });
  return keywordHits.slice(0, 2).map((line) => line.lineId);
}

function defaultIntegrationReport(): IntegrationReport {
  return {
    engineMode: 'deterministic-local',
    nebius: {
      requested: false,
      status: 'not_requested',
      fastModel: null,
      reasoningModel: null,
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message: 'Offline deterministic mode active. No external model requests were sent.',
    },
    tavily: {
      requested: false,
      status: 'not_requested',
      standardsChecked: 0,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: 'Live standard verification not requested. Unchecked standards remain marked external_unverified.',
    },
  };
}

export interface TraceOptions {
  nowIso?: string;
  integration?: IntegrationReport;
}

export function traceTender(request: TraceRequest, options?: TraceOptions): TraceResult {
  const startTime = performance.now();
  const generatedAt = options?.nowIso ?? new Date().toISOString();

  const sortedAddenda = [...request.addenda].sort((a, b) => a.addendumSeq - b.addendumSeq);
  const baselineIndexed = indexDocument(request.baseline);
  const addendaIndexed = sortedAddenda.map((doc) => indexDocument(doc));
  const allIndexedDocs: IndexedDocument[] = [baselineIndexed, ...addendaIndexed];
  const docById = new Map<string, IndexedDocument>();
  allIndexedDocs.forEach((doc) => docById.set(doc.input.id, doc));

  const baselineClauseMap = new Map<string, ParsedClause>();
  for (const clause of baselineIndexed.clauses) {
    baselineClauseMap.set(clause.clauseId, clause);
  }
  for (const clause of baselineIndexed.clauses) {
    if (clause.targetClauseId !== clause.clauseId && !baselineClauseMap.has(clause.targetClauseId)) {
      baselineClauseMap.set(clause.targetClauseId, clause);
    }
  }

  const { lines: boqLines, errors: csvErrors } = parseBoqCsv(request.boqCsv);

  // Track ordered clause mutations by targetClauseId to preserve chained overrides without double counting.
  const chainMap = new Map<
    string,
    {
      baseline: ParsedClause | null;
      steps: Array<{
        doc: IndexedDocument;
        clause: ParsedClause;
        priorClause: ParsedClause | null;
      }>;
    }
  >();

  for (const doc of addendaIndexed) {
    for (const clause of doc.clauses) {
      const targetId = clause.targetClauseId;
      let entry = chainMap.get(targetId);
      if (!entry) {
        entry = {
          baseline: baselineClauseMap.get(targetId) ?? null,
          steps: [],
        };
        chainMap.set(targetId, entry);
      }
      const prevStep = entry.steps[entry.steps.length - 1];
      entry.steps.push({
        doc,
        clause,
        priorClause: prevStep ? prevStep.clause : entry.baseline,
      });
    }
  }

  const findings: ClauseFinding[] = [];
  const referencedStandards = new Map<string, Set<string>>();

  const recordStandardCodes = (codes: string[], clauseId: string) => {
    for (const code of codes) {
      let set = referencedStandards.get(code);
      if (!set) {
        set = new Set<string>();
        referencedStandards.set(code, set);
      }
      set.add(clauseId);
    }
  };

  // Capture standards already mentioned in baseline clauses that might not be amended directly.
  for (const clause of baselineIndexed.clauses) {
    recordStandardCodes(extractStandards(clause.text), clause.clauseId);
  }

  for (const [targetClauseId, entry] of chainMap.entries()) {
    if (entry.steps.length === 0) {
      continue;
    }

    const baseClause = entry.baseline;
    const stepRecords: ClauseChangeStep[] = [];
    const totalSteps = entry.steps.length;

    for (let i = 0; i < totalSteps; i += 1) {
      const step = entry.steps[i]!;
      const isLast = i === totalSteps - 1;
      const oldText = step.priorClause?.text ?? baseClause?.text ?? '';
      const newText = step.clause.text;
      const cls = classifyClauseChange(oldText, newText, step.clause.isFootnote || Boolean(baseClause?.isFootnote));
      const stdCodes = extractStandards(newText);
      recordStandardCodes(stdCodes, targetClauseId);

      const nextStep = entry.steps[i + 1];
      let chainStatus: ClauseChangeStep['chainStatus'] = isLast ? 'effective' : 'superseded';
      if (nextStep) {
        if (nextStep.clause.action === 'revert') {
          chainStatus = 'reverted';
        } else if (nextStep.clause.action === 'partial_revert') {
          chainStatus = 'partially_reverted';
        }
      }

      const oldSpan = step.priorClause?.span ?? {
        documentId: baselineIndexed.input.id,
        addendumSeq: 0,
        sha256: baselineIndexed.sha256,
        section: step.clause.section,
        clauseId: targetClauseId,
        startLine: 1,
        endLine: 1,
        start: 0,
        end: 0,
        quote: '',
        verified: true,
      };

      const stepAction = step.clause.action === 'baseline' ? 'amend' : step.clause.action;
      stepRecords.push({
        stepId: `${targetClauseId}-seq${step.doc.input.addendumSeq}-s${i + 1}`,
        documentId: step.doc.input.id,
        addendumSeq: step.doc.input.addendumSeq,
        issuedDate: step.doc.input.issuedDate,
        reference: step.doc.input.reference,
        clauseId: step.clause.clauseId,
        targetClauseId,
        section: step.clause.section,
        changeType: cls.changeType,
        action: stepAction,
        chainStatus,
        oldSpan,
        newSpan: step.clause.span,
        oldValueLabel: cls.oldValueLabel,
        newValueLabel: cls.newValueLabel,
        summary: cls.summary,
        multiplierFactor: cls.multiplierFactor,
        quantityOverrideMilli: cls.proposedQtyMilli,
        flatFeeCents: cls.proposedFlatFeeCents,
        revertAttribute: step.clause.revertAttribute,
        externalStandardCodes: stdCodes,
        notes: cls.reviewReasons,
        isFootnote: step.clause.isFootnote,
      });
    }

    const effectiveStepEntry = entry.steps[totalSteps - 1]!;
    const effectiveOldText = baseClause?.text ?? effectiveStepEntry.priorClause?.text ?? '';
    const effectiveNewText = effectiveStepEntry.clause.text;
    const isUnstructured = Boolean(effectiveStepEntry.clause.isUnstructured);
    const normalizedOld = normalizeNewlines(effectiveOldText).trim();
    const normalizedNew = normalizeNewlines(effectiveNewText).trim();
    const isExactMatch = !isUnstructured && normalizedOld === normalizedNew;

    if (isExactMatch && totalSteps === 1) {
      continue;
    }

    const isRevertedToBaseline = Boolean(baseClause) && isExactMatch;
    const rawClassification = classifyClauseChange(
      effectiveOldText,
      effectiveNewText,
      effectiveStepEntry.clause.isFootnote || Boolean(baseClause?.isFootnote),
    );
    const finalClassification = isRevertedToBaseline
      ? {
          changeType: 'text_amendment' as const,
          severity: 'low' as const,
          confidence: 1,
          multiplierFactor: null,
          proposedQtyMilli: null,
          proposedFlatFeeCents: null,
          proposedUnitLabel: null,
          oldValueLabel: 'Baseline wording',
          newValueLabel: 'Reverted to baseline',
          summary: 'Effective addendum reverts this clause back to baseline wording; net cost impact is zero.',
          reviewReasons: [] as string[],
        }
      : isUnstructured
        ? {
            ...rawClassification,
            severity:
              rawClassification.severity === 'low' ? ('medium' as const) : rawClassification.severity,
            multiplierFactor: null,
            proposedQtyMilli: null,
            proposedFlatFeeCents: null,
            proposedUnitLabel: null,
            oldValueLabel: 'No linked baseline clause',
            newValueLabel: 'Unbracketed addendum text',
            summary: `Unbracketed addendum paragraph (${effectiveStepEntry.clause.clauseId}) requires manual review: ${normalizedNew.slice(0, 140)}${normalizedNew.length > 140 ? '...' : ''}`,
            reviewReasons: [
              'Unbracketed free-text addendum paragraph lacks a structured clause reference; review manually for scope, specification, or cost impact.',
              ...rawClassification.reviewReasons,
            ],
          }
        : rawClassification;
    const hasChainedOverride = totalSteps > 1;
    const revertedSeqs = [
      ...new Set(
        entry.steps.flatMap((step) => step.clause.revertedAddendumSeqs),
      ),
    ];

    // If a chained addendum partially reverts, preserve non-reverted earlier summary note and elevate clarity.
    const chainStatus: ClauseFinding['chainStatus'] =
      effectiveStepEntry.clause.action === 'revert' || isRevertedToBaseline
        ? 'reverted'
        : effectiveStepEntry.clause.action === 'partial_revert'
          ? 'partially_reverted'
          : 'effective';

    const linkedLineIds = matchBoqLines(
      effectiveStepEntry.clause.clauseId,
      targetClauseId,
      finalClassification.changeType,
      effectiveStepEntry.clause.isFootnote || Boolean(baseClause?.isFootnote),
      `${effectiveOldText} ${effectiveNewText}`,
      boqLines,
    );

    const stdCodes = [
      ...new Set([
        ...extractStandards(effectiveOldText),
        ...extractStandards(effectiveNewText),
      ]),
    ];

    const hasDeterministicPricing =
      !isUnstructured &&
      (isRevertedToBaseline ||
        finalClassification.multiplierFactor !== null ||
        finalClassification.proposedQtyMilli !== null ||
        (finalClassification.proposedFlatFeeCents !== null && finalClassification.proposedFlatFeeCents > 0));

    const reviewReasons = [...finalClassification.reviewReasons];
    if (!isUnstructured && !hasDeterministicPricing && reviewReasons.length === 0) {
      reviewReasons.push(
        `No deterministic pricing rule applies to this ${finalClassification.changeType.replace(/_/g, ' ')}; verify cost impact manually.`,
      );
    }
    if (linkedLineIds.length === 0 && !isRevertedToBaseline) {
      reviewReasons.push('No BoQ cost line matched automatically; assign or confirm no cost impact.');
    }
    if (hasChainedOverride) {
      reviewReasons.push(
        `Chained addendum sequence (${entry.steps.map((s) => `Add. ${s.doc.input.addendumSeq}`).join(' to ')}): only effective state is recosted.`,
      );
    }

    const baselineSpan = baseClause?.span ?? {
      documentId: baselineIndexed.input.id,
      addendumSeq: 0,
      sha256: baselineIndexed.sha256,
      section: effectiveStepEntry.clause.section,
      clauseId: targetClauseId,
      startLine: 1,
      endLine: 1,
      start: 0,
      end: 0,
      quote: '',
      verified: true,
    };

    const findingId = `F-${targetClauseId}`;
    const userDecision = request.reviewDecisions?.[findingId];
    const autoNeedsReview =
      isUnstructured ||
      !hasDeterministicPricing ||
      finalClassification.reviewReasons.length > 0 ||
      (linkedLineIds.length === 0 && !isRevertedToBaseline) ||
      finalClassification.changeType === 'freight_terms' ||
      (finalClassification.changeType === 'unit_flip' && (finalClassification.multiplierFactor ?? 1) >= 10);

    const status: ClauseFinding['status'] = userDecision
      ? userDecision.status
      : autoNeedsReview
        ? 'needs_review'
        : 'auto_applied';

    findings.push({
      findingId,
      clauseId: targetClauseId,
      section: effectiveStepEntry.clause.section,
      changeType: finalClassification.changeType,
      severity:
        hasChainedOverride && finalClassification.severity === 'low' && !isRevertedToBaseline
          ? 'medium'
          : finalClassification.severity,
      confidence: finalClassification.confidence,
      status,
      reviewReasons,
      chainStatus,
      hasChainedOverride,
      revertedAddendumSeqs: revertedSeqs,
      oldSpan: baselineSpan,
      newSpan: effectiveStepEntry.clause.span,
      priorEffectiveSpan: totalSteps > 1 ? entry.steps[totalSteps - 2]!.clause.span : null,
      diffTokens: diffTokens(effectiveOldText, effectiveNewText),
      oldValueLabel: finalClassification.oldValueLabel,
      newValueLabel: finalClassification.newValueLabel,
      summary: hasChainedOverride
        ? `${finalClassification.summary} (Chained override across ${totalSteps} addenda; prior edit preserved without double-counting.)`
        : finalClassification.summary,
      source: 'deterministic',
      linkedLineIds,
      externalStandardCodes: stdCodes,
      chain: stepRecords,
      proposedMultiplierFactor: finalClassification.multiplierFactor,
      proposedQuantityMilli: finalClassification.proposedQtyMilli,
      proposedFlatFeeCents: finalClassification.proposedFlatFeeCents,
      proposedUnitLabel: finalClassification.proposedUnitLabel,
      isFootnote: effectiveStepEntry.clause.isFootnote || Boolean(baseClause?.isFootnote),
    });
  }

  // Merge optional external AI findings (from Nebius Token Factory).
  // Strictly re-verify every citation span and NEVER allow model-supplied pricing.
  if (request.externalAiFindings && request.externalAiFindings.length > 0) {
    for (let i = 0; i < request.externalAiFindings.length; i += 1) {
      const ext: ExternalAiFindingInput = request.externalAiFindings[i]!;
      const doc = docById.get(ext.documentId);
      const existing = findings.find((f) => f.clauseId === ext.clauseId);
      const oldSpan = locateVerifiedQuoteSpan(
        baselineIndexed,
        ext.oldQuote,
        ext.clauseId,
        'AI Citation',
        ext.oldStart,
        ext.oldEnd,
      );
      const newSpan = doc
        ? locateVerifiedQuoteSpan(
            doc,
            ext.newQuote,
            ext.clauseId,
            'AI Citation',
            ext.newStart,
            ext.newEnd,
          )
        : {
            documentId: ext.documentId,
            addendumSeq: ext.addendumSeq,
            sha256: '',
            section: 'AI Citation',
            clauseId: ext.clauseId,
            startLine: 1,
            endLine: 1,
            start: 0,
            end: 0,
            quote: ext.newQuote,
            verified: false,
          };

      const spanValid = newSpan.verified && (ext.oldQuote.length === 0 || oldSpan.verified);

      if (existing) {
        if (!spanValid) {
          existing.reviewReasons.push('Token Factory suggested citation failed exact span validation and was quarantined.');
          if (!request.reviewDecisions?.[existing.findingId]) {
            existing.status = 'needs_review';
          }
        } else {
          existing.linkedLineIds = [...new Set([...existing.linkedLineIds, ...ext.suggestedLineIds.filter((id) => boqLines.some((b) => b.lineId === id))])];
          if (ext.summary && !existing.reviewReasons.some((r) => r.includes('Token Factory note'))) {
            existing.reviewReasons.push(`Token Factory note (${ext.modelTier ?? 'fast'} tier, span verified): ${ext.summary}`);
          }
        }
        continue;
      }

      const aiFindingId = `AI-${ext.clauseId}-${i + 1}`;
      const decision = request.reviewDecisions?.[aiFindingId];
      const validLineIds = ext.suggestedLineIds.filter((id) => boqLines.some((b) => b.lineId === id));
      const reasons: string[] = [
        spanValid
          ? 'Additional candidate extracted by Nebius Token Factory with verified span; confirm cost impact manually.'
          : 'Token Factory citation failed exact Unicode span validation; quarantined for human review.',
      ];

      findings.push({
        findingId: aiFindingId,
        clauseId: ext.clauseId,
        section: newSpan.section,
        changeType: ext.changeType,
        severity: spanValid ? 'medium' : 'high',
        confidence: spanValid ? Math.max(0.1, Math.min(0.99, ext.confidence)) : 0.25,
        status: decision ? decision.status : 'needs_review',
        reviewReasons: reasons,
        chainStatus: 'effective',
        hasChainedOverride: false,
        revertedAddendumSeqs: [],
        oldSpan,
        newSpan,
        priorEffectiveSpan: null,
        diffTokens: diffTokens(ext.oldQuote, ext.newQuote),
        oldValueLabel: ext.oldQuote.slice(0, 48) || 'Not matched',
        newValueLabel: ext.newQuote.slice(0, 48) || 'Not matched',
        summary: ext.summary,
        source: 'nebius_token_factory',
        linkedLineIds: validLineIds,
        externalStandardCodes: extractStandards(ext.newQuote),
        chain: [],
        proposedMultiplierFactor: null,
        proposedQuantityMilli: null,
        proposedFlatFeeCents: null,
        proposedUnitLabel: null,
        isFootnote: false,
      });
    }
  }

  // Validate every emitted citation span deterministically.
  let totalSpans = 0;
  let validSpans = 0;
  const invalidDetails: string[] = [];

  const checkSpan = (span: ClauseFinding['oldSpan'], label: string, allowEmpty = false) => {
    totalSpans += 1;
    const doc = docById.get(span.documentId);
    if (!doc) {
      invalidDetails.push(`${label}: unknown document "${span.documentId}"`);
      return;
    }
    if (allowEmpty && span.quote === '' && span.start === 0 && span.end === 0) {
      span.verified = true;
      validSpans += 1;
      return;
    }
    if (span.quote === '') {
      span.verified = false;
      invalidDetails.push(`${label}: empty citation quote in ${span.documentId}`);
      return;
    }
    const ok = verifyUnicodeSpan(doc.input.text, span.start, span.end, span.quote);
    span.verified = ok;
    if (ok) {
      validSpans += 1;
    } else {
      invalidDetails.push(`${label}: Unicode span ${span.start}..${span.end} mismatch in ${span.documentId}`);
    }
  };

  for (const finding of findings) {
    checkSpan(finding.oldSpan, `${finding.findingId}.oldSpan`, true);
    checkSpan(finding.newSpan, `${finding.findingId}.newSpan`, false);
    for (const step of finding.chain) {
      checkSpan(step.oldSpan, `${step.stepId}.oldSpan`, true);
      checkSpan(step.newSpan, `${step.stepId}.newSpan`, false);
    }
  }

  const spanValidation: SpanValidationReport = {
    totalSpans,
    validSpans,
    invalidSpans: totalSpans - validSpans,
    invalidDetails,
  };

  // Resolve external standard verification status (default external_unverified, never fake live).
  const providedStandardsByCode = new Map<string, ExternalStandardEvidence>();
  for (const std of request.externalStandards ?? []) {
    providedStandardsByCode.set(std.code.toUpperCase(), std);
  }

  const standards: ExternalStandardEvidence[] = [];
  for (const [code, clauseSet] of referencedStandards.entries()) {
    const matched = providedStandardsByCode.get(code.toUpperCase());
    if (matched) {
      standards.push({
        ...matched,
        clauseIds: [...new Set([...matched.clauseIds, ...clauseSet])],
      });
    } else {
      standards.push({
        code,
        status: 'external_unverified',
        title: `Public standard reference ${code}`,
        url: null,
        fetchedAt: null,
        snippet: 'External verification has not been executed in offline mode. Recosting continues deterministically.',
        snippetSha256: null,
        clauseIds: [...clauseSet],
        provider: 'none',
      });
    }
  }

  // Deterministic integer-cents recosting per BoQ line.
  const lineFindingsMap = new Map<string, ClauseFinding[]>();
  for (const finding of findings) {
    for (const lineId of finding.linkedLineIds) {
      let arr = lineFindingsMap.get(lineId);
      if (!arr) {
        arr = [];
        lineFindingsMap.set(lineId, arr);
      }
      arr.push(finding);
    }
  }

  const baselineTotalsPre = boqLines.reduce(
    (acc, line) => {
      acc.cost += lineAmountCents(line.qtyMilli, line.unitCostCents, 1);
      acc.bid += lineAmountCents(line.qtyMilli, line.unitPriceCents, 1);
      return acc;
    },
    { cost: 0, bid: 0 },
  );
  const defaultTargetMarginBps =
    request.targetMarginBps !== undefined
      ? Math.max(-2000, Math.min(8000, Math.round(request.targetMarginBps)))
      : computeMarginBps(baselineTotalsPre.bid, baselineTotalsPre.cost);

  const recostedLines: RecostLineResult[] = [];
  const lineExposureMap = new Map<string, number>();

  for (const line of boqLines) {
    const linked = lineFindingsMap.get(line.lineId) ?? [];
    const adjustment = request.lineAdjustments?.[line.lineId];

    let appliedMultiplier = 1;
    let revisedQtyMilli = line.qtyMilli;
    let revisedUnit = line.unit;
    let unitFlipped = false;
    let additionalFeeCents = 0;
    let needsReview = false;
    let lineMaxSeverity: SeverityLevel | null = null;
    const appliedReasons: string[] = [];

    if (!adjustment?.excludeImpact) {
      for (const finding of linked) {
        const decision = request.reviewDecisions?.[finding.findingId];
        if (decision?.status === 'no_impact') {
          appliedReasons.push(`${finding.clauseId}: marked no cost impact by reviewer.`);
          continue;
        }
        if (decision?.status === 'deferred') {
          needsReview = true;
          appliedReasons.push(`${finding.clauseId}: deferred for later review.`);
          lineMaxSeverity = maxSeverity(lineMaxSeverity, finding.severity);
          continue;
        }

        lineMaxSeverity = maxSeverity(lineMaxSeverity, finding.severity);
        if (finding.status === 'needs_review') {
          needsReview = true;
        }

        if (decision?.status === 'overridden') {
          if (decision.overrideMultiplierFactor !== undefined && decision.overrideMultiplierFactor > 0) {
            appliedMultiplier = decision.overrideMultiplierFactor;
            if (appliedMultiplier !== 1) {
              unitFlipped = true;
            }
          }
          if (decision.overrideQtyMilli !== undefined && decision.overrideQtyMilli >= 0) {
            revisedQtyMilli = decision.overrideQtyMilli;
          }
          if (decision.overrideFlatFeeCents !== undefined && decision.overrideFlatFeeCents >= 0) {
            additionalFeeCents += decision.overrideFlatFeeCents;
          }
          appliedReasons.push(`${finding.clauseId}: manual reviewer override applied (${decision.note || 'no note'}).`);
          continue;
        }

        if (finding.proposedMultiplierFactor !== null && finding.proposedMultiplierFactor !== 1) {
          appliedMultiplier = finding.proposedMultiplierFactor;
          unitFlipped = true;
          if (finding.proposedUnitLabel) {
            revisedUnit = finding.proposedUnitLabel;
          }
          appliedReasons.push(`${finding.clauseId}: unit basis multiplier ${appliedMultiplier}x (${finding.oldValueLabel} to ${finding.newValueLabel}).`);
        }

        if (finding.proposedQuantityMilli !== null) {
          revisedQtyMilli = finding.proposedQuantityMilli;
          const qtyDisplay =
            finding.changeType === 'quantity_change'
              ? finding.newValueLabel
              : formatQtyMilli(finding.proposedQuantityMilli);
          appliedReasons.push(`${finding.clauseId}: quantity revised to ${qtyDisplay}.`);
        }

        if (finding.proposedFlatFeeCents !== null && finding.proposedFlatFeeCents > 0) {
          additionalFeeCents += finding.proposedFlatFeeCents;
          appliedReasons.push(`${finding.clauseId}: explicit flat fee added.`);
        }

        if (
          finding.proposedMultiplierFactor === null &&
          finding.proposedQuantityMilli === null &&
          (finding.proposedFlatFeeCents === null || finding.proposedFlatFeeCents === 0)
        ) {
          appliedReasons.push(`${finding.clauseId}: ${finding.changeType.replace(/_/g, ' ')} flagged.`);
        }
      }
    }

    if (adjustment) {
      if (adjustment.multiplierFactor !== undefined && adjustment.multiplierFactor > 0) {
        appliedMultiplier = adjustment.multiplierFactor;
        unitFlipped = appliedMultiplier !== 1;
      }
      if (adjustment.revisedQtyMilli !== undefined && adjustment.revisedQtyMilli >= 0) {
        revisedQtyMilli = adjustment.revisedQtyMilli;
      }
      if (adjustment.additionalFeeCents !== undefined && adjustment.additionalFeeCents >= 0) {
        additionalFeeCents = adjustment.additionalFeeCents;
      }
      if (adjustment.note) {
        appliedReasons.push(`Line adjustment: ${adjustment.note}`);
      }
    }

    const baselineCostCents = lineAmountCents(line.qtyMilli, line.unitCostCents, 1);
    const revisedCostCents = lineAmountCents(revisedQtyMilli, line.unitCostCents, appliedMultiplier) + additionalFeeCents;
    const costDeltaCents = revisedCostCents - baselineCostCents;

    const baselineBidExTaxCents = lineAmountCents(line.qtyMilli, line.unitPriceCents, 1);
    // Notice why suppliers lose money when an addendum hits: existing unit price stays fixed on bid unless repriced,
    // OR revised qty changes revenue linearly while unpriced unit-flip/fees erode margin unless repriced by target margin!
    const revisedBidExTaxCents = lineAmountCents(revisedQtyMilli, line.unitPriceCents, 1);
    const bidDeltaExTaxCents = revisedBidExTaxCents - baselineBidExTaxCents;

    const baselineTaxCents = applyBpsCents(baselineBidExTaxCents, line.taxBps);
    const revisedTaxCents = applyBpsCents(revisedBidExTaxCents, line.taxBps);
    const revisedBidIncTaxCents = revisedBidExTaxCents + revisedTaxCents;

    const baselineMarginCents = baselineBidExTaxCents - baselineCostCents;
    const revisedMarginCents = revisedBidExTaxCents - revisedCostCents;
    const baselineMarginBps = computeMarginBps(baselineBidExTaxCents, baselineCostCents);
    const revisedMarginBps = computeMarginBps(revisedBidExTaxCents, revisedCostCents);
    const marginDriftBps = revisedMarginBps - baselineMarginBps;

    const targetMarginBidExTaxCents = bidForTargetMarginCents(revisedCostCents, defaultTargetMarginBps);
    const targetMarginProfitCents = targetMarginBidExTaxCents - revisedCostCents;
    const targetMarginDeltaVsBaselineBidCents = targetMarginBidExTaxCents - baselineBidExTaxCents;

    const affected = linked.length > 0 || costDeltaCents !== 0 || Boolean(adjustment);
    if (affected) {
      lineExposureMap.set(line.lineId, costDeltaCents);
    }

    recostedLines.push({
      lineId: line.lineId,
      category: line.category,
      clauseRef: line.clauseRef,
      description: line.description,
      baselineUnit: line.unit,
      revisedUnit,
      unitFlipped,
      appliedMultiplier,
      baselineQtyMilli: line.qtyMilli,
      revisedQtyMilli,
      unitCostCents: line.unitCostCents,
      unitPriceCents: line.unitPriceCents,
      taxBps: line.taxBps,
      shippingFlag: line.shippingFlag,
      baselineCostCents,
      revisedCostCents,
      costDeltaCents,
      baselineBidExTaxCents,
      revisedBidExTaxCents,
      bidDeltaExTaxCents,
      baselineTaxCents,
      revisedTaxCents,
      revisedBidIncTaxCents,
      baselineMarginCents,
      revisedMarginCents,
      baselineMarginBps,
      revisedMarginBps,
      marginDriftBps,
      affected,
      needsReview,
      maxSeverity: lineMaxSeverity,
      linkedFindingIds: linked.map((f) => f.findingId),
      appliedReasons,
      additionalFeeCents,
      targetMarginBidExTaxCents,
      targetMarginProfitCents,
      targetMarginDeltaVsBaselineBidCents,
      notes: line.notes,
    });
  }

  // Risk register built deterministically from findings, standards, and span gates.
  const risks: RiskItem[] = [];
  for (const finding of findings) {
    const exposure = finding.linkedLineIds.reduce((sum, id) => sum + (lineExposureMap.get(id) ?? 0), 0);
    const isResolved = finding.status === 'accepted' || finding.status === 'no_impact' || finding.status === 'overridden';
    risks.push({
      riskId: `R-${finding.clauseId}`,
      severity: finding.severity,
      category: finding.changeType,
      title: `${finding.clauseId}: ${finding.changeType.replace(/_/g, ' ')}`,
      detail: finding.summary,
      clauseId: finding.clauseId,
      linkedLineIds: finding.linkedLineIds,
      status: isResolved ? 'mitigated' : finding.status === 'needs_review' ? 'review_required' : 'open',
      financialExposureCents: exposure,
    });
  }

  const unverifiedStandards = standards.filter((s) => s.status !== 'verified_live');
  if (unverifiedStandards.length > 0) {
    risks.push({
      riskId: 'R-EXT-STDS',
      severity: 'medium',
      category: 'external_standard',
      title: `${unverifiedStandards.length} external standard reference(s) unverified`,
      detail: `Not authoritatively verified: ${unverifiedStandards.map((s) => `${s.code} (${s.status})`).join(', ')}.`,
      clauseId: unverifiedStandards[0]!.clauseIds[0] ?? 'N/A',
      linkedLineIds: [],
      status: 'review_required',
      financialExposureCents: 0,
    });
  }

  if (spanValidation.invalidSpans > 0) {
    risks.push({
      riskId: 'R-SPAN-INVALID',
      severity: 'critical',
      category: 'span_validation',
      title: `${spanValidation.invalidSpans} citation span(s) failed deterministic verification`,
      detail: spanValidation.invalidDetails.join('; '),
      clauseId: 'SYSTEM',
      linkedLineIds: [],
      status: 'review_required',
      financialExposureCents: 0,
    });
  }

  risks.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  // Summary rollups strictly summed from integer cents lines.
  const baselineCostCents = recostedLines.reduce((sum, l) => sum + l.baselineCostCents, 0);
  const revisedCostCents = recostedLines.reduce((sum, l) => sum + l.revisedCostCents, 0);
  const baselineBidExTaxCents = recostedLines.reduce((sum, l) => sum + l.baselineBidExTaxCents, 0);
  const revisedBidExTaxCents = recostedLines.reduce((sum, l) => sum + l.revisedBidExTaxCents, 0);
  const baselineTaxCents = recostedLines.reduce((sum, l) => sum + l.baselineTaxCents, 0);
  const revisedTaxCents = recostedLines.reduce((sum, l) => sum + l.revisedTaxCents, 0);
  const revisedBidIncTaxCents = revisedBidExTaxCents + revisedTaxCents;
  const baselineMarginCents = baselineBidExTaxCents - baselineCostCents;
  const revisedMarginCents = revisedBidExTaxCents - revisedCostCents;
  const baselineMarginBps = computeMarginBps(baselineBidExTaxCents, baselineCostCents);
  const revisedMarginBps = computeMarginBps(revisedBidExTaxCents, revisedCostCents);
  const targetMarginBidExTaxCents = recostedLines.reduce((sum, l) => sum + l.targetMarginBidExTaxCents, 0);
  const targetMarginProfitCents = targetMarginBidExTaxCents - revisedCostCents;

  const latencyMs = Math.max(0, Math.round((performance.now() - startTime) * 100) / 100);

  return {
    caseId: request.caseId,
    title: request.title,
    buyer: request.buyer,
    jurisdiction: request.jurisdiction,
    referenceCode: request.referenceCode,
    currency: request.currency,
    generatedAt,
    documents: allIndexedDocs.map((doc) => doc.digest),
    findings,
    lines: recostedLines,
    standards,
    risks,
    summary: {
      currency: request.currency,
      baselineCostCents,
      revisedCostCents,
      costDeltaCents: revisedCostCents - baselineCostCents,
      baselineBidExTaxCents,
      revisedBidExTaxCents,
      bidDeltaExTaxCents: revisedBidExTaxCents - baselineBidExTaxCents,
      baselineTaxCents,
      revisedTaxCents,
      revisedBidIncTaxCents,
      baselineMarginCents,
      revisedMarginCents,
      marginDriftBps: revisedMarginBps - baselineMarginBps,
      baselineMarginBps,
      revisedMarginBps,
      targetMarginBps: defaultTargetMarginBps,
      targetMarginBidExTaxCents,
      targetMarginProfitCents,
      targetMarginDeltaVsBaselineBidCents: targetMarginBidExTaxCents - baselineBidExTaxCents,
      totalLines: recostedLines.length,
      affectedLines: recostedLines.filter((l) => l.affected).length,
      unitFlipCount: findings.filter((f) => f.changeType === 'unit_flip').length,
      negatedMandateCount: findings.filter((f) => f.changeType === 'negated_mandate').length,
      chainedOverrideCount: findings.filter((f) => f.hasChainedOverride).length,
      freightTermCount: findings.filter((f) => f.changeType === 'freight_terms').length,
      needsReviewCount: findings.filter((f) => f.status === 'needs_review').length,
      criticalCount: risks.filter((r) => r.severity === 'critical').length,
      highCount: risks.filter((r) => r.severity === 'high').length,
      externalStandardsCount: standards.length,
      externalVerifiedCount: standards.filter((s) => s.status === 'verified_live').length,
      latencyMs,
    },
    spanValidation,
    csvErrors,
    integration: options?.integration ?? defaultIntegrationReport(),
  };
}
