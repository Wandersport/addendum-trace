import { parseBoqSchedule } from './import.ts';
import { classifyClauseChange, diffTokens, extractStandards, normalizeNewlines } from './diff.ts';
import {
  applyBpsCentsBigInt,
  assertSafeBigInt,
  bidForTargetMarginCentsBigInt,
  computeMarginBpsBigInt,
  computeMarginStatus,
  formatCents,
  formatMultiplierLabel,
  formatQtyMilli,
  isValidPositiveRatio,
  lineAmountCentsBigInt,
  lineAmountCentsByRatioBigInt,
} from './money.ts';
import { indexDocument, locateVerifiedQuoteSpan } from './parser.ts';
import type { IndexedDocument, ParsedClause } from './parser.ts';
import { sha256Hex, verifyUnicodeSpan } from './sha256.ts';
import type {
  BoqLineAdjustment,
  BoqLineInput,
  ClauseChangeStep,
  ClauseFinding,
  CurrencyCode,
  ExternalAiFindingInput,
  ExternalStandardEvidence,
  IntegrationReport,
  RationalFactor,
  RecostLineResult,
  ReviewDecision,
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

function computeFindingSourceHash(
  finding: {
    findingId: string;
    clauseId: string;
    changeType: ClauseFinding['changeType'];
    oldSpan: ClauseFinding['oldSpan'];
    newSpan: ClauseFinding['newSpan'];
    proposedMultiplierFactor: number | null;
    proposedMultiplierRatio?: RationalFactor | null;
    proposedQuantityMilli: number | null;
    proposedFlatFeeCents: number | null;
    proposedFlatFeeCurrency?: CurrencyCode | null;
    chain: ClauseChangeStep[];
    linkedLineIds: string[];
  },
  currency: CurrencyCode,
): string {
  return sha256Hex(
    JSON.stringify({
      findingId: finding.findingId,
      clauseId: finding.clauseId,
      changeType: finding.changeType,
      currency,
      oldQuote: finding.oldSpan.quote,
      newQuote: finding.newSpan.quote,
      proposedMultiplierFactor: finding.proposedMultiplierFactor,
      proposedMultiplierRatio: finding.proposedMultiplierRatio ?? null,
      proposedQuantityMilli: finding.proposedQuantityMilli,
      proposedFlatFeeCents: finding.proposedFlatFeeCents,
      proposedFlatFeeCurrency: finding.proposedFlatFeeCurrency ?? null,
      chain: finding.chain.map((step) => ({
        addendumSeq: step.addendumSeq,
        action: step.action,
        oldQuote: step.oldSpan.quote,
        newQuote: step.newSpan.quote,
      })),
      linkedLineIds: [...finding.linkedLineIds].sort(),
    }),
  );
}

function computeLineSourceHash(
  line: BoqLineInput,
  linked: ClauseFinding[],
  currency: CurrencyCode,
): string {
  return sha256Hex(
    JSON.stringify({
      lineId: line.lineId,
      clauseRef: line.clauseRef,
      unit: line.unit,
      qtyMilli: line.qtyMilli,
      unitCostCents: line.unitCostCents,
      unitPriceCents: line.unitPriceCents,
      taxBps: line.taxBps,
      shippingFlag: line.shippingFlag,
      currency,
      linked: [...linked]
        .sort((a, b) => a.findingId.localeCompare(b.findingId))
        .map((f) => ({ findingId: f.findingId, sourceHash: f.sourceHash ?? '' })),
    }),
  );
}

function isDecisionStaleForFinding(
  finding: ClauseFinding,
  decision: ReviewDecision | undefined,
): boolean {
  return Boolean(
    decision &&
      decision.basisHash !== undefined &&
      finding.sourceHash !== undefined &&
      decision.basisHash !== finding.sourceHash,
  );
}

function isAdjustmentStaleForLine(
  lineSourceHash: string,
  adjustment: BoqLineAdjustment | undefined,
): boolean {
  return Boolean(
    adjustment &&
      adjustment.basisHash !== undefined &&
      adjustment.basisHash !== lineSourceHash,
  );
}

function hasFeeCurrencyMismatch(finding: ClauseFinding, currency: CurrencyCode): boolean {
  return Boolean(
    finding.proposedFlatFeeCurrency &&
      finding.proposedFlatFeeCurrency !== currency &&
      finding.proposedFlatFeeCents !== null &&
      finding.proposedFlatFeeCents > 0,
  );
}

function formatRatioMultiplier(ratio: RationalFactor | null | undefined, factor: number): string {
  return `${formatMultiplierLabel(ratio, factor)}x`;
}

const KEYWORD_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'not', 'but', 'can', 'may', 'per', 'all', 'any',
  'our', 'out', 'who', 'has', 'had', 'its', 'via', 'use', 'new', 'old', 'box', 'lot',
  'set', 'las', 'los', 'una', 'uno', 'con', 'por', 'del', 'que', 'sin', 'sus', 'mas',
  'muy', 'son', 'ser', 'hay', 'ver', 'nos', 'les', 'era', 'fue', 'eso', 'esa', 'ese',
  'dos', 'ano', 'that', 'this', 'with', 'from', 'will', 'shall', 'must', 'have', 'been',
  'were', 'when', 'where', 'only', 'each', 'both', 'into', 'than', 'then', 'they',
  'their', 'terms', 'price', 'priced', 'unit', 'units', 'supply', 'furnish', 'provide',
  'include', 'including', 'quantity', 'mandatory', 'optional', 'required', 'fixed',
  'within', 'days', 'months', 'weeks', 'para', 'como', 'esta', 'este', 'estas',
  'estos', 'sobre', 'entre', 'desde', 'hasta', 'donde', 'cuando', 'debe', 'sera',
  'seran', 'puede', 'pueden', 'precio', 'unidad', 'unidades', 'cantidad', 'suministro',
  'suministrar', 'incluir', 'incluido', 'incluida', 'obligatorio', 'obligatoria',
  'opcional', 'fijo', 'fija', 'dias', 'meses', 'semanas', 'plazo', 'segun', 'parte',
  'todos', 'todas',
]);

function foldForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function significantTokens(text: string): Set<string> {
  const tokens = foldForMatch(text)
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !KEYWORD_STOPWORDS.has(tok));
  return new Set(tokens);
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
        /\b(freight|shipping|delivery|logistics|transport|crane|transporte|flete|entrega|logistica|grua|descarga|portes|almacen)\b/i.test(
          foldForMatch(`${line.category} ${line.description}`),
        ),
    );
    if (shipping.length > 0) {
      return shipping.map((line) => line.lineId);
    }
  }

  const clauseTokens = significantTokens(clauseText);
  if (clauseTokens.size === 0) {
    return [];
  }
  const scored = boqLines
    .map((line) => {
      const lineTokens = significantTokens(`${line.category} ${line.description}`);
      let hits = 0;
      for (const tok of lineTokens) {
        if (clauseTokens.has(tok)) {
          hits += 1;
        }
      }
      return { lineId: line.lineId, hits };
    })
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  if (scored.length === 0) {
    return [];
  }
  const bestHits = scored[0]!.hits;
  return scored
    .filter((item) => item.hits === bestHits)
    .slice(0, 2)
    .map((item) => item.lineId);
}

const INCOTERM_FREIGHT_RE =
  /\b(?:dap|ddp|cif|exw|fob|delivery|entrega|freight|shipping|portes|transporte)\b/i;
const INCOTERM_CODE_RE = /\b(?:dap|ddp|cif|exw|fob)\b/i;

function lexicalTokensForAlignment(text: string): Set<string> {
  const result = new Set<string>();
  for (const tok of significantTokens(text)) {
    if (!/^\d+$/.test(tok)) {
      result.add(tok);
    }
  }
  return result;
}

function scoreUnstructuredPair(addClause: ParsedClause, candidate: ParsedClause): number | null {
  if (normalizeNewlines(candidate.text).trim() === normalizeNewlines(addClause.text).trim()) {
    return 1;
  }
  const addTokens = lexicalTokensForAlignment(addClause.text);
  const candTokens = lexicalTokensForAlignment(candidate.text);
  const union = new Set([...addTokens, ...candTokens]);
  if (union.size === 0) {
    return null;
  }
  let shared = 0;
  for (const tok of addTokens) {
    if (candTokens.has(tok)) {
      shared += 1;
    }
  }
  if (shared === 0) {
    return null;
  }
  const jaccard = shared / union.size;
  const addSection = foldForMatch(addClause.section);
  const sameNamedSection = addSection !== 'general terms' && addSection === foldForMatch(candidate.section);
  const bothFreightIncoterms =
    sameNamedSection &&
    INCOTERM_CODE_RE.test(addClause.text) &&
    INCOTERM_CODE_RE.test(candidate.text) &&
    INCOTERM_FREIGHT_RE.test(addClause.text) &&
    INCOTERM_FREIGHT_RE.test(candidate.text);

  if (shared >= 2 && jaccard >= 0.28) {
    return Math.min(0.99, jaccard + (sameNamedSection ? 0.05 : 0));
  }
  if (shared === 1 && jaccard >= 0.5) {
    return Math.min(0.99, jaccard + (sameNamedSection ? 0.05 : 0));
  }
  if (bothFreightIncoterms && shared >= 1) {
    return Math.min(0.99, 0.32 + jaccard * 0.5);
  }
  return null;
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

  const { lines: boqLines, errors: csvErrors } = parseBoqSchedule(request.boqCsv);

  const unstructuredPool: Array<{ targetId: string; clause: ParsedClause }> = baselineIndexed.clauses
    .filter((c) => Boolean(c.isUnstructured))
    .map((c) => ({ targetId: c.clauseId, clause: c }));
  const alignmentScores = new Map<string, number>();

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
    const matchedThisDoc = new Set<string>();
    const assignedTargets = new Map<number, { targetId: string; score: number }>();
    const unstructIndices: number[] = [];

    for (let idx = 0; idx < doc.clauses.length; idx += 1) {
      if (doc.clauses[idx]!.isUnstructured) {
        unstructIndices.push(idx);
      }
    }

    // Pass 1: exact text matches first so edited paragraphs never claim an unchanged copy.
    for (const idx of unstructIndices) {
      const addClause = doc.clauses[idx]!;
      const normAdd = normalizeNewlines(addClause.text).trim();
      const addSection = foldForMatch(addClause.section);
      let exactPick: { targetId: string; sameSection: boolean } | null = null;
      for (const cand of unstructuredPool) {
        if (matchedThisDoc.has(cand.targetId)) {
          continue;
        }
        if (normalizeNewlines(cand.clause.text).trim() === normAdd) {
          const sameSection = addSection !== 'general terms' && addSection === foldForMatch(cand.clause.section);
          if (!exactPick || (sameSection && !exactPick.sameSection)) {
            exactPick = { targetId: cand.targetId, sameSection };
            if (sameSection) {
              break;
            }
          }
        }
      }
      if (exactPick) {
        matchedThisDoc.add(exactPick.targetId);
        assignedTargets.set(idx, { targetId: exactPick.targetId, score: 1 });
      }
    }

    // Pass 2: global-best fuzzy assignment across remaining unmatched clauses and pool candidates.
    const scoredPairs: Array<{ idx: number; targetId: string; score: number; sameSection: boolean; candStart: number; addStart: number }> = [];
    for (const idx of unstructIndices) {
      if (assignedTargets.has(idx)) {
        continue;
      }
      const addClause = doc.clauses[idx]!;
      const addSection = foldForMatch(addClause.section);
      for (const cand of unstructuredPool) {
        if (matchedThisDoc.has(cand.targetId)) {
          continue;
        }
        const score = scoreUnstructuredPair(addClause, cand.clause);
        if (score !== null) {
          const sameSection = addSection !== 'general terms' && addSection === foldForMatch(cand.clause.section);
          scoredPairs.push({
            idx,
            targetId: cand.targetId,
            score,
            sameSection,
            candStart: cand.clause.span.start,
            addStart: addClause.span.start,
          });
        }
      }
    }
    scoredPairs.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.sameSection !== b.sameSection) return a.sameSection ? -1 : 1;
      if (a.candStart !== b.candStart) return a.candStart - b.candStart;
      return a.addStart - b.addStart;
    });
    for (const pair of scoredPairs) {
      if (assignedTargets.has(pair.idx) || matchedThisDoc.has(pair.targetId)) {
        continue;
      }
      matchedThisDoc.add(pair.targetId);
      assignedTargets.set(pair.idx, { targetId: pair.targetId, score: pair.score });
    }

    const poolById = new Map(unstructuredPool.map((item) => [item.targetId, item]));
    for (let idx = 0; idx < doc.clauses.length; idx += 1) {
      const clause = doc.clauses[idx]!;
      let targetId = clause.targetClauseId;
      if (clause.isUnstructured) {
        const assigned = assignedTargets.get(idx);
        if (assigned) {
          targetId = assigned.targetId;
          alignmentScores.set(targetId, assigned.score);
          const poolEntry = poolById.get(targetId);
          if (poolEntry) {
            poolEntry.clause = clause;
          }
        } else {
          // Track newly introduced unstructured clause so later addenda can chain amendments onto it.
          const newEntry = { targetId, clause };
          unstructuredPool.push(newEntry);
          poolById.set(targetId, newEntry);
        }
      }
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
      const cls = classifyClauseChange(
        oldText,
        newText,
        step.clause.isFootnote || Boolean(baseClause?.isFootnote),
        request.currency,
      );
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
        multiplierRatio: cls.multiplierRatio ?? null,
        quantityOverrideMilli: cls.proposedQtyMilli,
        flatFeeCents: cls.proposedFlatFeeCents,
        flatFeeCurrency: cls.proposedFlatFeeCurrency ?? null,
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
    const isMatchedUnstructured = isUnstructured && Boolean(baseClause?.isUnstructured);
    const alignmentScore = isMatchedUnstructured ? (alignmentScores.get(targetClauseId) ?? 0) : null;
    const normalizedOld = normalizeNewlines(effectiveOldText).trim();
    const normalizedNew = normalizeNewlines(effectiveNewText).trim();
    const isExactMatch = (!isUnstructured || isMatchedUnstructured) && normalizedOld === normalizedNew;

    if (isExactMatch && totalSteps === 1) {
      continue;
    }

    const isRevertedToBaseline = Boolean(baseClause) && isExactMatch;
    const rawClassification = classifyClauseChange(
      effectiveOldText,
      effectiveNewText,
      effectiveStepEntry.clause.isFootnote || Boolean(baseClause?.isFootnote),
      request.currency,
    );
    const finalClassification = isRevertedToBaseline
      ? {
          changeType: 'text_amendment' as const,
          severity: 'low' as const,
          confidence: 1,
          multiplierFactor: null,
          multiplierRatio: null,
          proposedQtyMilli: null,
          proposedFlatFeeCents: null,
          proposedFlatFeeCurrency: null,
          proposedUnitLabel: null,
          oldValueLabel: 'Baseline wording',
          newValueLabel: 'Reverted to baseline',
          summary: 'Effective addendum reverts this clause back to baseline wording; net cost impact is zero.',
          reviewReasons: [] as string[],
        }
      : isMatchedUnstructured
        ? {
            ...rawClassification,
            reviewReasons: [
              `Aligned unbracketed plain-text paragraph to ${baseClause!.clauseId} by lexical overlap (${Math.round((alignmentScore ?? 0) * 100)}%); confirm clause mapping and cost impact before finalizing.`,
              ...rawClassification.reviewReasons,
            ],
          }
        : isUnstructured
          ? {
              ...rawClassification,
              severity:
                rawClassification.severity === 'low' ? ('medium' as const) : rawClassification.severity,
              multiplierFactor: null,
              multiplierRatio: null,
              proposedQtyMilli: null,
              proposedFlatFeeCents: null,
              proposedFlatFeeCurrency: null,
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
    const isMultiLineFee =
      !isUnstructured &&
      finalClassification.proposedFlatFeeCents !== null &&
      finalClassification.proposedFlatFeeCents > 0 &&
      linkedLineIds.length > 1;
    const isMultiLineQty =
      !isUnstructured &&
      finalClassification.proposedQtyMilli !== null &&
      linkedLineIds.length > 1;
    const isMultiLineMult =
      !isUnstructured &&
      finalClassification.multiplierFactor !== null &&
      finalClassification.multiplierFactor !== 1 &&
      linkedLineIds.length > 1;
    const feeCurrencyMismatch =
      Boolean(
        finalClassification.proposedFlatFeeCurrency &&
          finalClassification.proposedFlatFeeCurrency !== request.currency &&
          (finalClassification.proposedFlatFeeCents ?? 0) > 0,
      );

    if (isMultiLineFee) {
      const feeCurr = finalClassification.proposedFlatFeeCurrency ?? request.currency;
      reviewReasons.push(
        `Flat fee (${formatCents(finalClassification.proposedFlatFeeCents!, feeCurr)}) is linked to ${linkedLineIds.length} BoQ lines (${linkedLineIds.join(', ')}); not auto-applied to avoid duplicating the amount. Allocate per line in BoQ Recost & Margin.`,
      );
    }
    if (isMultiLineQty) {
      const qtyDisplay =
        finalClassification.changeType === 'quantity_change'
          ? finalClassification.newValueLabel
          : formatQtyMilli(finalClassification.proposedQtyMilli!);
      reviewReasons.push(
        `Quantity update (${qtyDisplay}) is linked to ${linkedLineIds.length} BoQ lines (${linkedLineIds.join(', ')}); not auto-applied to avoid misapplying one clause quantity across multiple lines. Update affected lines manually in BoQ Recost & Margin.`,
      );
    }
    if (isMultiLineMult) {
      const multLabel = formatRatioMultiplier(
        finalClassification.multiplierRatio ?? null,
        finalClassification.multiplierFactor!,
      );
      reviewReasons.push(
        `Unit-basis multiplier (${multLabel}) is linked to ${linkedLineIds.length} BoQ lines (${linkedLineIds.join(', ')}); not auto-applied because linked lines may use different units. Confirm per line in BoQ Recost & Margin.`,
      );
    }

    if (!isUnstructured && !hasDeterministicPricing && reviewReasons.length === 0) {
      reviewReasons.push(
        `No deterministic pricing rule applies to this ${finalClassification.changeType.replace(/_/g, ' ')}; verify cost impact manually.`,
      );
    }
    if (linkedLineIds.length === 0 && !isRevertedToBaseline) {
      reviewReasons.push(
        csvErrors.length > 0
          ? 'Cost schedule has validation errors; BoQ line linkage is incomplete until schedule issues are fixed.'
          : 'No BoQ cost line matched automatically; assign or confirm no cost impact.',
      );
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
    const largeUnitSwing =
      finalClassification.changeType === 'unit_flip' &&
      (isValidPositiveRatio(finalClassification.multiplierRatio)
        ? BigInt(finalClassification.multiplierRatio.numerator) >=
            10n * BigInt(finalClassification.multiplierRatio.denominator) ||
          BigInt(finalClassification.multiplierRatio.denominator) >=
            10n * BigInt(finalClassification.multiplierRatio.numerator)
        : finalClassification.multiplierFactor === null ||
          finalClassification.multiplierFactor >= 10 ||
          finalClassification.multiplierFactor <= 0.1);
    const autoNeedsReview =
      isUnstructured ||
      !hasDeterministicPricing ||
      finalClassification.reviewReasons.length > 0 ||
      isMultiLineFee ||
      isMultiLineQty ||
      isMultiLineMult ||
      feeCurrencyMismatch ||
      (linkedLineIds.length === 0 && !isRevertedToBaseline) ||
      finalClassification.changeType === 'freight_terms' ||
      largeUnitSwing;

    const draftFinding: ClauseFinding = {
      findingId,
      clauseId: targetClauseId,
      section: effectiveStepEntry.clause.section,
      changeType: finalClassification.changeType,
      severity:
        hasChainedOverride && finalClassification.severity === 'low' && !isRevertedToBaseline
          ? 'medium'
          : finalClassification.severity,
      confidence: finalClassification.confidence,
      status: autoNeedsReview ? 'needs_review' : 'auto_applied',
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
      proposedMultiplierRatio: finalClassification.multiplierRatio ?? null,
      proposedQuantityMilli: finalClassification.proposedQtyMilli,
      proposedFlatFeeCents: finalClassification.proposedFlatFeeCents,
      proposedFlatFeeCurrency: finalClassification.proposedFlatFeeCurrency ?? null,
      proposedUnitLabel: finalClassification.proposedUnitLabel,
      isFootnote: effectiveStepEntry.clause.isFootnote || Boolean(baseClause?.isFootnote),
    };
    draftFinding.sourceHash = computeFindingSourceHash(draftFinding, request.currency);

    const decisionStale = isDecisionStaleForFinding(draftFinding, userDecision);
    if (decisionStale && userDecision) {
      draftFinding.decisionStale = true;
      draftFinding.status = 'needs_review';
      draftFinding.reviewReasons.push(
        `Prior reviewer decision ("${userDecision.status.replace(/_/g, ' ')}") is stale because the clause text, currency, chain, or linked BoQ mapping changed; re-review before relying on it.`,
      );
    } else if (userDecision) {
      const multiLineOverrideBlocked =
        userDecision.status === 'overridden' &&
        linkedLineIds.length > 1 &&
        ((userDecision.overrideMultiplierFactor !== undefined &&
          userDecision.overrideMultiplierFactor > 0 &&
          userDecision.overrideMultiplierFactor !== 1) ||
          (userDecision.overrideQtyMilli !== undefined && userDecision.overrideQtyMilli >= 0) ||
          (userDecision.overrideFlatFeeCents !== undefined && userDecision.overrideFlatFeeCents > 0));
      if (multiLineOverrideBlocked) {
        draftFinding.reviewReasons.push(
          `Finding-level override was not auto-applied across ${linkedLineIds.length} linked BoQ lines (${linkedLineIds.join(', ')}) to avoid duplicating amounts or guessing assignments. Adjust each line individually in BoQ Recost & Margin.`,
        );
      }
      const keepNeedsReviewForMultiLine =
        multiLineOverrideBlocked ||
        (userDecision.status === 'accepted' &&
          (isMultiLineFee || isMultiLineQty || isMultiLineMult || feeCurrencyMismatch));
      draftFinding.status = keepNeedsReviewForMultiLine ? 'needs_review' : userDecision.status;
    }

    findings.push(draftFinding);
  }

  // Merge optional external AI findings (from Nebius Token Factory or Nebius AI Cloud).
  // Strictly re-verify every citation span and NEVER allow model-supplied pricing.
  if (request.externalAiFindings && request.externalAiFindings.length > 0) {
    for (let i = 0; i < request.externalAiFindings.length; i += 1) {
      const ext: ExternalAiFindingInput = request.externalAiFindings[i]!;
      const findingAdapter =
        ext.providerAdapter ??
        (options?.integration?.nebiusProvider === 'ai_cloud' ? 'ai_cloud' : 'token_factory');
      const findingSource: ClauseFinding['source'] =
        findingAdapter === 'ai_cloud' ? 'nebius_ai_cloud' : 'nebius_token_factory';
      const adapterShortName = findingAdapter === 'ai_cloud' ? 'AI Cloud' : 'Token Factory';
      const adapterFullName = findingAdapter === 'ai_cloud' ? 'Nebius AI Cloud' : 'Nebius Token Factory';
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
          existing.reviewReasons.push(`${adapterShortName} suggested citation failed exact span validation and was quarantined.`);
          if (!request.reviewDecisions?.[existing.findingId]) {
            existing.status = 'needs_review';
          }
        } else {
          existing.linkedLineIds = [...new Set([...existing.linkedLineIds, ...ext.suggestedLineIds.filter((id) => boqLines.some((b) => b.lineId === id))])];
          if (ext.summary && !existing.reviewReasons.some((r) => r.includes(`${adapterShortName} note`))) {
            existing.reviewReasons.push(`${adapterShortName} note (${ext.modelTier ?? 'fast'} tier, span verified): ${ext.summary}`);
          }
        }
        continue;
      }

      const aiFindingId = `AI-${ext.clauseId}-${i + 1}`;
      const decision = request.reviewDecisions?.[aiFindingId];
      const validLineIds = ext.suggestedLineIds.filter((id) => boqLines.some((b) => b.lineId === id));
      const reasons: string[] = [
        spanValid
          ? `Additional candidate extracted by ${adapterFullName} with verified span; confirm cost impact manually.`
          : `${adapterShortName} citation failed exact Unicode span validation; quarantined for human review.`,
      ];

      const aiFinding: ClauseFinding = {
        findingId: aiFindingId,
        clauseId: ext.clauseId,
        section: newSpan.section,
        changeType: ext.changeType,
        severity: spanValid ? 'medium' : 'high',
        confidence: spanValid ? Math.max(0.1, Math.min(0.99, ext.confidence)) : 0.25,
        status: 'needs_review',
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
        source: findingSource,
        linkedLineIds: validLineIds,
        externalStandardCodes: extractStandards(ext.newQuote),
        chain: [],
        proposedMultiplierFactor: null,
        proposedMultiplierRatio: null,
        proposedQuantityMilli: null,
        proposedFlatFeeCents: null,
        proposedFlatFeeCurrency: null,
        proposedUnitLabel: null,
        isFootnote: false,
      };
      aiFinding.sourceHash = computeFindingSourceHash(aiFinding, request.currency);
      if (isDecisionStaleForFinding(aiFinding, decision)) {
        aiFinding.decisionStale = true;
        aiFinding.reviewReasons.push(
          `Prior reviewer decision ("${decision!.status.replace(/_/g, ' ')}") is stale because this candidate finding changed; review again.`,
        );
      } else if (decision) {
        aiFinding.status = decision.status;
      }
      findings.push(aiFinding);
    }
  }

  // Validate every unique emitted citation span deterministically (including priorEffectiveSpan).
  let totalSpans = 0;
  let validSpans = 0;
  const invalidDetails: string[] = [];
  const checkedSpanCache = new Map<string, boolean>();

  const checkSpan = (span: ClauseFinding['oldSpan'], label: string, allowEmpty = false) => {
    const key = `${span.documentId}|${span.start}|${span.end}|${span.sha256}|${allowEmpty ? '1' : '0'}|${span.quote}`;
    const existingResult = checkedSpanCache.get(key);
    if (existingResult !== undefined) {
      span.verified = existingResult;
      return;
    }

    totalSpans += 1;
    const doc = docById.get(span.documentId);
    if (!doc) {
      span.verified = false;
      checkedSpanCache.set(key, false);
      invalidDetails.push(`${label}: unknown document "${span.documentId}"`);
      return;
    }
    if (allowEmpty && span.quote === '' && span.start === 0 && span.end === 0) {
      span.verified = true;
      checkedSpanCache.set(key, true);
      validSpans += 1;
      return;
    }
    if (span.quote === '') {
      span.verified = false;
      checkedSpanCache.set(key, false);
      invalidDetails.push(`${label}: empty citation quote in ${span.documentId}`);
      return;
    }
    const ok = verifyUnicodeSpan(doc.input.text, span.start, span.end, span.quote);
    span.verified = ok;
    checkedSpanCache.set(key, ok);
    if (ok) {
      validSpans += 1;
    } else {
      invalidDetails.push(`${label}: Unicode span ${span.start}..${span.end} mismatch in ${span.documentId}`);
    }
  };

  for (const finding of findings) {
    checkSpan(finding.oldSpan, `${finding.findingId}.oldSpan`, true);
    checkSpan(finding.newSpan, `${finding.findingId}.newSpan`, false);
    if (finding.priorEffectiveSpan) {
      checkSpan(finding.priorEffectiveSpan, `${finding.findingId}.priorEffectiveSpan`, false);
    }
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

  let baselineCostPreBig = 0n;
  let baselineBidPreBig = 0n;
  for (const line of boqLines) {
    baselineCostPreBig += lineAmountCentsBigInt(line.qtyMilli, line.unitCostCents, 1);
    baselineBidPreBig += lineAmountCentsBigInt(line.qtyMilli, line.unitPriceCents, 1);
  }
  const defaultTargetMarginBps =
    request.targetMarginBps !== undefined
      ? Math.max(-2000, Math.min(8000, Math.round(request.targetMarginBps)))
      : (() => {
          const computed = computeMarginBpsBigInt(baselineBidPreBig, baselineCostPreBig);
          return Number(computed < -5000n ? -5000n : computed > 9000n ? 9000n : computed);
        })();

  const allErrors = [...csvErrors];
  const recostedLines: RecostLineResult[] = [];
  const lineExposureMap = new Map<string, bigint>();
  let anyLineOverflow = false;

  for (const line of boqLines) {
    const linked = lineFindingsMap.get(line.lineId) ?? [];
    const lineSourceHash = computeLineSourceHash(line, linked, request.currency);
    const adjustment = request.lineAdjustments?.[line.lineId];
    const adjustmentStale = isAdjustmentStaleForLine(lineSourceHash, adjustment);
    const activeAdjustment = adjustment && !adjustmentStale ? adjustment : undefined;

    let appliedMultiplier = 1;
    let appliedMultiplierRatio: RationalFactor | undefined;
    let revisedQtyMilli = line.qtyMilli;
    let revisedUnit = line.unit;
    let unitFlipped = false;
    let additionalFeeBig = 0n;
    let needsReview = false;
    let lineMaxSeverity: SeverityLevel | null = null;
    const appliedReasons: string[] = [];

    if (adjustmentStale && adjustment) {
      needsReview = true;
      appliedReasons.push(
        `Manual line adjustment${adjustment.note ? ` ("${adjustment.note}")` : ''} is stale because the BoQ row, currency, or linked clause changed; prior manual values were not applied.`,
      );
    }

    if (!activeAdjustment?.excludeImpact) {
      interface ActiveProposal {
        finding: ClauseFinding;
        multFactor: number | null;
        multRatio: RationalFactor | null;
        unitLabel: string | null;
        qtyMilli: number | null;
        qtyDisplay: string | null;
        feeCents: number | null;
        isOverride: boolean;
        overrideNote: string;
        multiLineBlocked: { mult: boolean; qty: boolean; fee: boolean };
        currencyBlocked: boolean;
      }

      const activeProposals: ActiveProposal[] = [];

      for (const finding of linked) {
        const rawDecision = request.reviewDecisions?.[finding.findingId];
        const decisionStale = isDecisionStaleForFinding(finding, rawDecision);
        const decision = rawDecision && !decisionStale ? rawDecision : undefined;
        const multiLine = finding.linkedLineIds.length > 1;

        if (decisionStale && rawDecision) {
          needsReview = true;
          appliedReasons.push(
            `${finding.clauseId}: prior reviewer decision ("${rawDecision.status.replace(/_/g, ' ')}") is stale and was ignored.`,
          );
        }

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
          const wantsMult =
            decision.overrideMultiplierFactor !== undefined &&
            decision.overrideMultiplierFactor > 0 &&
            decision.overrideMultiplierFactor !== 1;
          const wantsQty = decision.overrideQtyMilli !== undefined && decision.overrideQtyMilli >= 0;
          const wantsFee = decision.overrideFlatFeeCents !== undefined && decision.overrideFlatFeeCents > 0;
          activeProposals.push({
            finding,
            multFactor: wantsMult && !multiLine ? decision.overrideMultiplierFactor! : null,
            multRatio:
              wantsMult && !multiLine && isValidPositiveRatio(decision.overrideMultiplierRatio)
                ? decision.overrideMultiplierRatio
                : null,
            unitLabel: null,
            qtyMilli: wantsQty && !multiLine ? decision.overrideQtyMilli! : null,
            qtyDisplay: wantsQty ? formatQtyMilli(decision.overrideQtyMilli!) : null,
            feeCents: wantsFee && !multiLine ? decision.overrideFlatFeeCents! : null,
            isOverride: true,
            overrideNote: decision.note || 'no note',
            multiLineBlocked: {
              mult: wantsMult && multiLine,
              qty: wantsQty && multiLine,
              fee: wantsFee && multiLine,
            },
            currencyBlocked: false,
          });
          continue;
        }

        const hasMult =
          finding.proposedMultiplierFactor !== null && finding.proposedMultiplierFactor !== 1;
        const hasQty = finding.proposedQuantityMilli !== null;
        const hasFee = finding.proposedFlatFeeCents !== null && finding.proposedFlatFeeCents > 0;
        const feeMismatch = hasFee && hasFeeCurrencyMismatch(finding, request.currency);

        activeProposals.push({
          finding,
          multFactor: hasMult && !multiLine ? finding.proposedMultiplierFactor : null,
          multRatio:
            hasMult && !multiLine && isValidPositiveRatio(finding.proposedMultiplierRatio)
              ? finding.proposedMultiplierRatio
              : null,
          unitLabel: hasMult && !multiLine ? finding.proposedUnitLabel : null,
          qtyMilli: hasQty && !multiLine ? finding.proposedQuantityMilli : null,
          qtyDisplay: hasQty
            ? finding.changeType === 'quantity_change'
              ? finding.newValueLabel
              : formatQtyMilli(finding.proposedQuantityMilli!)
            : null,
          feeCents: hasFee && !multiLine && !feeMismatch ? finding.proposedFlatFeeCents : null,
          isOverride: false,
          overrideNote: '',
          multiLineBlocked: {
            mult: hasMult && multiLine,
            qty: hasQty && multiLine,
            fee: hasFee && multiLine,
          },
          currencyBlocked: feeMismatch,
        });
      }

      const multProposals = activeProposals.filter((p) => p.multFactor !== null);
      const qtyProposals = activeProposals.filter((p) => p.qtyMilli !== null);
      const crossClauseConflict =
        multProposals.length > 0 &&
        qtyProposals.length > 0 &&
        new Set([...multProposals, ...qtyProposals].map((p) => p.finding.findingId)).size > 1;
      const multConflict = multProposals.length > 1 || crossClauseConflict;
      const qtyConflict = qtyProposals.length > 1 || crossClauseConflict;

      if (multConflict || qtyConflict) {
        needsReview = true;
        const involved = [...new Set([...multProposals, ...qtyProposals].map((p) => p.finding))];
        const conflictDesc = involved
          .map((f) => {
            const prop = activeProposals.find((p) => p.finding.findingId === f.findingId)!;
            const parts: string[] = [];
            if (prop.multFactor !== null) {
              parts.push(`multiplier ${formatRatioMultiplier(prop.multRatio, prop.multFactor)}`);
            }
            if (prop.qtyMilli !== null) {
              parts.push(`quantity ${prop.qtyDisplay ?? formatQtyMilli(prop.qtyMilli)}`);
            }
            return `${f.clauseId} (${parts.join(', ')})`;
          })
          .join(' vs ');
        appliedReasons.push(
          `Multi-clause pricing conflict between ${conflictDesc}; automated multiplier/quantity withheld pending manual adjustment.`,
        );
        for (const f of involved) {
          const reason = `Multi-clause pricing conflict on ${line.lineId} (${conflictDesc}); resolve manually in BoQ Recost & Margin or mark the non-applicable clause as no cost impact.`;
          if (!f.reviewReasons.includes(reason)) {
            f.reviewReasons.push(reason);
          }
          const rawDec = request.reviewDecisions?.[f.findingId];
          const decStale = isDecisionStaleForFinding(f, rawDec);
          if (!rawDec || decStale || rawDec.status !== 'no_impact') {
            f.status = 'needs_review';
          }
        }
      }

      for (const prop of activeProposals) {
        const { finding } = prop;
        let touched = false;

        if (prop.multiLineBlocked.fee) {
          needsReview = true;
          touched = true;
          appliedReasons.push(
            `${finding.clauseId}: flat fee not auto-applied because clause links to ${finding.linkedLineIds.length} BoQ lines (${finding.linkedLineIds.join(', ')}); allocate manually per line.`,
          );
        }
        if (prop.multiLineBlocked.qty) {
          needsReview = true;
          touched = true;
          appliedReasons.push(
            `${finding.clauseId}: quantity update not auto-applied because clause links to ${finding.linkedLineIds.length} BoQ lines (${finding.linkedLineIds.join(', ')}); update per line manually.`,
          );
        }
        if (prop.multiLineBlocked.mult) {
          needsReview = true;
          touched = true;
          appliedReasons.push(
            `${finding.clauseId}: unit multiplier not auto-applied because clause links to ${finding.linkedLineIds.length} BoQ lines (${finding.linkedLineIds.join(', ')}); confirm per line manually.`,
          );
        }
        if (prop.currencyBlocked) {
          needsReview = true;
          touched = true;
          appliedReasons.push(
            `${finding.clauseId}: explicit fee in ${finding.proposedFlatFeeCurrency} withheld because tender currency is ${request.currency}; convert manually.`,
          );
        }

        if (prop.multFactor !== null && !multConflict) {
          appliedMultiplier = prop.multFactor;
          appliedMultiplierRatio = prop.multRatio ?? undefined;
          if (prop.unitLabel) {
            unitFlipped = true;
            revisedUnit = prop.unitLabel;
          }
          touched = true;
          if (!prop.isOverride) {
            appliedReasons.push(
              `${finding.clauseId}: unit basis multiplier ${formatRatioMultiplier(prop.multRatio, prop.multFactor)} (${finding.oldValueLabel} to ${finding.newValueLabel}).`,
            );
          }
        }

        if (prop.qtyMilli !== null && !qtyConflict) {
          revisedQtyMilli = prop.qtyMilli;
          touched = true;
          if (!prop.isOverride) {
            appliedReasons.push(`${finding.clauseId}: quantity revised to ${prop.qtyDisplay}.`);
          }
        }

        if (prop.feeCents !== null && prop.feeCents > 0) {
          additionalFeeBig += BigInt(prop.feeCents);
          touched = true;
          if (!prop.isOverride) {
            appliedReasons.push(`${finding.clauseId}: explicit flat fee added.`);
          }
        }

        if (prop.isOverride && (touched || (!prop.multiLineBlocked.fee && !prop.multiLineBlocked.qty && !prop.multiLineBlocked.mult))) {
          appliedReasons.push(`${finding.clauseId}: manual reviewer override applied (${prop.overrideNote}).`);
        } else if (!touched) {
          appliedReasons.push(`${finding.clauseId}: ${finding.changeType.replace(/_/g, ' ')} flagged.`);
        }
      }
    }

    if (activeAdjustment) {
      if (activeAdjustment.multiplierFactor !== undefined && activeAdjustment.multiplierFactor > 0) {
        const changedMultiplier = activeAdjustment.multiplierFactor !== appliedMultiplier;
        appliedMultiplier = activeAdjustment.multiplierFactor;
        appliedMultiplierRatio = isValidPositiveRatio(activeAdjustment.multiplierRatio)
          ? activeAdjustment.multiplierRatio
          : undefined;
        if (activeAdjustment.multiplierFactor === 1 || changedMultiplier) {
          unitFlipped = false;
          revisedUnit = line.unit;
        }
      }
      if (activeAdjustment.revisedQtyMilli !== undefined && activeAdjustment.revisedQtyMilli >= 0) {
        revisedQtyMilli = activeAdjustment.revisedQtyMilli;
      }
      if (activeAdjustment.additionalFeeCents !== undefined && activeAdjustment.additionalFeeCents >= 0) {
        additionalFeeBig = BigInt(activeAdjustment.additionalFeeCents);
      }
      if (activeAdjustment.note) {
        appliedReasons.push(`Line adjustment: ${activeAdjustment.note}`);
      }
    }

    let calculationOverflow = false;
    let additionalFeeCents = 0;
    let baselineCostCents = 0;
    let revisedCostCents = 0;
    let costDeltaCents = 0;
    let baselineBidExTaxCents = 0;
    let revisedBidExTaxCents = 0;
    let bidDeltaExTaxCents = 0;
    let baselineTaxCents = 0;
    let revisedTaxCents = 0;
    let revisedBidIncTaxCents = 0;
    let baselineMarginCents = 0;
    let revisedMarginCents = 0;
    let baselineMarginBps = 0;
    let revisedMarginBps = 0;
    let baselineMarginStatus: RecostLineResult['baselineMarginStatus'] = 'zero_value';
    let revisedMarginStatus: RecostLineResult['revisedMarginStatus'] = 'zero_value';
    let marginDriftBps = 0;
    let targetMarginBidExTaxCents = 0;
    let targetMarginProfitCents = 0;
    let targetMarginDeltaVsBaselineBidCents = 0;

    try {
      const baseCostBig = lineAmountCentsBigInt(line.qtyMilli, line.unitCostCents, 1);
      const revBaseBig = appliedMultiplierRatio
        ? lineAmountCentsByRatioBigInt(revisedQtyMilli, line.unitCostCents, appliedMultiplierRatio)
        : lineAmountCentsBigInt(revisedQtyMilli, line.unitCostCents, appliedMultiplier);
      const revCostBig = revBaseBig + additionalFeeBig;
      const costDeltaBig = revCostBig - baseCostBig;

      const baseBidBig = lineAmountCentsBigInt(line.qtyMilli, line.unitPriceCents, 1);
      const revBidBig = lineAmountCentsBigInt(revisedQtyMilli, line.unitPriceCents, 1);
      const bidDeltaBig = revBidBig - baseBidBig;

      const baseTaxBig = applyBpsCentsBigInt(baseBidBig, line.taxBps);
      const revTaxBig = applyBpsCentsBigInt(revBidBig, line.taxBps);
      const revBidIncTaxBig = revBidBig + revTaxBig;

      const baseMarginBig = baseBidBig - baseCostBig;
      const revMarginBig = revBidBig - revCostBig;
      const baseMarginBpsBig = computeMarginBpsBigInt(baseBidBig, baseCostBig);
      const revMarginBpsBig = computeMarginBpsBigInt(revBidBig, revCostBig);
      baselineMarginStatus = computeMarginStatus(baseBidBig, baseCostBig);
      revisedMarginStatus = computeMarginStatus(revBidBig, revCostBig);
      const marginDriftBpsBig = revMarginBpsBig - baseMarginBpsBig;

      const targetBidBig = bidForTargetMarginCentsBigInt(revCostBig, defaultTargetMarginBps);
      const targetProfitBig = targetBidBig - revCostBig;
      const targetDeltaVsBaseBidBig = targetBidBig - baseBidBig;

      additionalFeeCents = assertSafeBigInt(additionalFeeBig, 'Additional fee');
      baselineCostCents = assertSafeBigInt(baseCostBig, 'Baseline cost');
      revisedCostCents = assertSafeBigInt(revCostBig, 'Revised cost');
      costDeltaCents = assertSafeBigInt(costDeltaBig, 'Cost delta');
      baselineBidExTaxCents = assertSafeBigInt(baseBidBig, 'Baseline bid');
      revisedBidExTaxCents = assertSafeBigInt(revBidBig, 'Revised bid');
      bidDeltaExTaxCents = assertSafeBigInt(bidDeltaBig, 'Bid delta');
      baselineTaxCents = assertSafeBigInt(baseTaxBig, 'Baseline tax');
      revisedTaxCents = assertSafeBigInt(revTaxBig, 'Revised tax');
      revisedBidIncTaxCents = assertSafeBigInt(revBidIncTaxBig, 'Revised bid inc tax');
      baselineMarginCents = assertSafeBigInt(baseMarginBig, 'Baseline margin');
      revisedMarginCents = assertSafeBigInt(revMarginBig, 'Revised margin');
      baselineMarginBps = assertSafeBigInt(baseMarginBpsBig, 'Baseline margin bps');
      revisedMarginBps = assertSafeBigInt(revMarginBpsBig, 'Revised margin bps');
      marginDriftBps = assertSafeBigInt(marginDriftBpsBig, 'Margin drift bps');
      targetMarginBidExTaxCents = assertSafeBigInt(targetBidBig, 'Target margin bid');
      targetMarginProfitCents = assertSafeBigInt(targetProfitBig, 'Target margin profit');
      targetMarginDeltaVsBaselineBidCents = assertSafeBigInt(
        targetDeltaVsBaseBidBig,
        'Target margin delta',
      );
    } catch (err) {
      calculationOverflow = true;
      anyLineOverflow = true;
      needsReview = true;
      const msg =
        err instanceof Error
          ? `Line "${line.lineId}" calculation overflow: ${err.message}`
          : `Line "${line.lineId}" calculation exceeds safe integer cents limit.`;
      appliedReasons.push(msg);
      allErrors.push({
        row: 0,
        column: 'amount',
        message: msg,
      });
    }

    const affected = linked.length > 0 || costDeltaCents !== 0 || Boolean(adjustment);
    if (affected && !calculationOverflow) {
      lineExposureMap.set(line.lineId, BigInt(costDeltaCents));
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
      appliedMultiplierRatio,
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
      baselineMarginStatus,
      revisedMarginStatus,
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
      sourceHash: lineSourceHash,
      adjustmentStale: adjustmentStale || undefined,
      calculationOverflow: calculationOverflow || undefined,
    });
  }

  // Risk register built deterministically from findings, standards, and span gates.
  const risks: RiskItem[] = [];
  for (const finding of findings) {
    let exposure = 0;
    try {
      const exposureBig = finding.linkedLineIds.reduce(
        (sum, id) => sum + (lineExposureMap.get(id) ?? 0n),
        0n,
      );
      exposure = assertSafeBigInt(exposureBig, 'Risk exposure');
    } catch {
      exposure = 0;
    }
    const isResolved =
      finding.status === 'accepted' ||
      finding.status === 'no_impact' ||
      finding.status === 'overridden';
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

  // Summary rollups strictly summed via BigInt and verified within safe integer bounds.
  let baselineCostCents = 0;
  let revisedCostCents = 0;
  let costDeltaCents = 0;
  let baselineBidExTaxCents = 0;
  let revisedBidExTaxCents = 0;
  let bidDeltaExTaxCents = 0;
  let baselineTaxCents = 0;
  let revisedTaxCents = 0;
  let revisedBidIncTaxCents = 0;
  let baselineMarginCents = 0;
  let revisedMarginCents = 0;
  let baselineMarginBps = 0;
  let revisedMarginBps = 0;
  let marginDriftBps = 0;
  let targetMarginBidExTaxCents = 0;
  let targetMarginProfitCents = 0;
  let targetMarginDeltaVsBaselineBidCents = 0;

  if (!anyLineOverflow) {
    try {
      const baseCostBig = recostedLines.reduce((s, l) => s + BigInt(l.baselineCostCents), 0n);
      const revCostBig = recostedLines.reduce((s, l) => s + BigInt(l.revisedCostCents), 0n);
      const baseBidBig = recostedLines.reduce((s, l) => s + BigInt(l.baselineBidExTaxCents), 0n);
      const revBidBig = recostedLines.reduce((s, l) => s + BigInt(l.revisedBidExTaxCents), 0n);
      const baseTaxBig = recostedLines.reduce((s, l) => s + BigInt(l.baselineTaxCents), 0n);
      const revTaxBig = recostedLines.reduce((s, l) => s + BigInt(l.revisedTaxCents), 0n);
      const revBidIncTaxBig = revBidBig + revTaxBig;
      const baseMarginBig = baseBidBig - baseCostBig;
      const revMarginBig = revBidBig - revCostBig;
      const baseMarginBpsBig = computeMarginBpsBigInt(baseBidBig, baseCostBig);
      const revMarginBpsBig = computeMarginBpsBigInt(revBidBig, revCostBig);
      const targetBidBig = recostedLines.reduce((s, l) => s + BigInt(l.targetMarginBidExTaxCents), 0n);
      const targetProfitBig = targetBidBig - revCostBig;

      baselineCostCents = assertSafeBigInt(baseCostBig, 'Summary baseline cost');
      revisedCostCents = assertSafeBigInt(revCostBig, 'Summary revised cost');
      costDeltaCents = assertSafeBigInt(revCostBig - baseCostBig, 'Summary cost delta');
      baselineBidExTaxCents = assertSafeBigInt(baseBidBig, 'Summary baseline bid');
      revisedBidExTaxCents = assertSafeBigInt(revBidBig, 'Summary revised bid');
      bidDeltaExTaxCents = assertSafeBigInt(revBidBig - baseBidBig, 'Summary bid delta');
      baselineTaxCents = assertSafeBigInt(baseTaxBig, 'Summary baseline tax');
      revisedTaxCents = assertSafeBigInt(revTaxBig, 'Summary revised tax');
      revisedBidIncTaxCents = assertSafeBigInt(revBidIncTaxBig, 'Summary revised bid inc tax');
      baselineMarginCents = assertSafeBigInt(baseMarginBig, 'Summary baseline margin');
      revisedMarginCents = assertSafeBigInt(revMarginBig, 'Summary revised margin');
      baselineMarginBps = assertSafeBigInt(baseMarginBpsBig, 'Summary baseline margin bps');
      revisedMarginBps = assertSafeBigInt(revMarginBpsBig, 'Summary revised margin bps');
      marginDriftBps = assertSafeBigInt(revMarginBpsBig - baseMarginBpsBig, 'Summary margin drift bps');
      targetMarginBidExTaxCents = assertSafeBigInt(targetBidBig, 'Summary target margin bid');
      targetMarginProfitCents = assertSafeBigInt(targetProfitBig, 'Summary target margin profit');
      targetMarginDeltaVsBaselineBidCents = assertSafeBigInt(
        targetBidBig - baseBidBig,
        'Summary target margin delta',
      );
    } catch (err) {
      allErrors.push({
        row: 0,
        column: 'summary',
        message:
          err instanceof Error
            ? `Aggregate tender total overflow: ${err.message}`
            : 'Aggregate tender total exceeds safe integer cents limit.',
      });
    }
  }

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
      costDeltaCents,
      baselineBidExTaxCents,
      revisedBidExTaxCents,
      bidDeltaExTaxCents,
      baselineTaxCents,
      revisedTaxCents,
      revisedBidIncTaxCents,
      baselineMarginCents,
      revisedMarginCents,
      marginDriftBps,
      baselineMarginBps,
      revisedMarginBps,
      targetMarginBps: defaultTargetMarginBps,
      targetMarginBidExTaxCents,
      targetMarginProfitCents,
      targetMarginDeltaVsBaselineBidCents,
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
    csvErrors: allErrors,
    integration: options?.integration ?? defaultIntegrationReport(),
  };
}
