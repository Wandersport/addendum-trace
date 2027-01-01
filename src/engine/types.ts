export type CurrencyCode = 'EUR' | 'USD';

export interface RationalFactor {
  numerator: number;
  denominator: number;
}

export type DocumentKind = 'baseline' | 'addendum';

export interface TenderDocumentInput {
  id: string;
  kind: DocumentKind;
  addendumSeq: number;
  title: string;
  reference: string;
  issuedDate: string;
  text: string;
}

export interface CitationSpan {
  documentId: string;
  addendumSeq: number;
  sha256: string;
  section: string;
  clauseId: string;
  startLine: number;
  endLine: number;
  start: number;
  end: number;
  quote: string;
  verified: boolean;
}

export type ChangeType =
  | 'unit_flip'
  | 'quantity_change'
  | 'negated_mandate'
  | 'freight_terms'
  | 'deadline_change'
  | 'warranty_or_bond'
  | 'standard_reference'
  | 'text_amendment';

export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low';

export type ReviewStatus =
  | 'auto_applied'
  | 'needs_review'
  | 'accepted'
  | 'overridden'
  | 'no_impact'
  | 'deferred';

export type ChainStatus = 'effective' | 'superseded' | 'reverted' | 'partially_reverted';

export interface DiffToken {
  kind: 'equal' | 'delete' | 'insert';
  value: string;
}

export interface ClauseChangeStep {
  stepId: string;
  documentId: string;
  addendumSeq: number;
  issuedDate: string;
  reference: string;
  clauseId: string;
  targetClauseId: string;
  section: string;
  changeType: ChangeType;
  action: 'amend' | 'override' | 'revert' | 'partial_revert' | 'add';
  chainStatus: ChainStatus;
  oldSpan: CitationSpan;
  newSpan: CitationSpan;
  oldValueLabel: string;
  newValueLabel: string;
  summary: string;
  multiplierFactor: number | null;
  multiplierRatio?: RationalFactor | null;
  quantityOverrideMilli: number | null;
  flatFeeCents: number | null;
  flatFeeCurrency?: CurrencyCode | null;
  revertAttribute: string | null;
  externalStandardCodes: string[];
  notes: string[];
  isFootnote: boolean;
}

export interface ClauseFinding {
  findingId: string;
  clauseId: string;
  section: string;
  changeType: ChangeType;
  severity: SeverityLevel;
  confidence: number;
  status: ReviewStatus;
  reviewReasons: string[];
  chainStatus: ChainStatus;
  hasChainedOverride: boolean;
  revertedAddendumSeqs: number[];
  oldSpan: CitationSpan;
  newSpan: CitationSpan;
  priorEffectiveSpan: CitationSpan | null;
  diffTokens: DiffToken[];
  oldValueLabel: string;
  newValueLabel: string;
  summary: string;
  source: 'deterministic' | 'nebius_token_factory' | 'nebius_ai_cloud';
  linkedLineIds: string[];
  externalStandardCodes: string[];
  chain: ClauseChangeStep[];
  proposedMultiplierFactor: number | null;
  proposedMultiplierRatio?: RationalFactor | null;
  proposedQuantityMilli: number | null;
  proposedFlatFeeCents: number | null;
  proposedFlatFeeCurrency?: CurrencyCode | null;
  proposedUnitLabel: string | null;
  isFootnote: boolean;
  sourceHash?: string;
  decisionStale?: boolean;
}

export interface BoqLineInput {
  lineId: string;
  category: string;
  clauseRef: string;
  description: string;
  unit: string;
  qtyMilli: number;
  unitCostCents: number;
  unitPriceCents: number;
  taxBps: number;
  shippingFlag: boolean;
  notes: string;
}

export interface BoqLineAdjustment {
  multiplierFactor?: number;
  multiplierRatio?: RationalFactor;
  revisedQtyMilli?: number;
  additionalFeeCents?: number;
  excludeImpact?: boolean;
  note?: string;
  basisHash?: string;
}

export interface ReviewDecision {
  findingId: string;
  status: 'accepted' | 'overridden' | 'no_impact' | 'deferred';
  overrideMultiplierFactor?: number;
  overrideMultiplierRatio?: RationalFactor;
  overrideQtyMilli?: number;
  overrideFlatFeeCents?: number;
  note: string;
  decidedAt: string;
  basisHash?: string;
}

export interface RecostLineResult {
  lineId: string;
  category: string;
  clauseRef: string;
  description: string;
  baselineUnit: string;
  revisedUnit: string;
  unitFlipped: boolean;
  appliedMultiplier: number;
  appliedMultiplierRatio?: RationalFactor;
  baselineQtyMilli: number;
  revisedQtyMilli: number;
  unitCostCents: number;
  unitPriceCents: number;
  taxBps: number;
  shippingFlag: boolean;
  baselineCostCents: number;
  revisedCostCents: number;
  costDeltaCents: number;
  baselineBidExTaxCents: number;
  revisedBidExTaxCents: number;
  bidDeltaExTaxCents: number;
  baselineTaxCents: number;
  revisedTaxCents: number;
  revisedBidIncTaxCents: number;
  baselineMarginCents: number;
  revisedMarginCents: number;
  baselineMarginBps: number;
  revisedMarginBps: number;
  baselineMarginStatus?: 'defined' | 'unpriced_loss' | 'zero_value';
  revisedMarginStatus?: 'defined' | 'unpriced_loss' | 'zero_value';
  marginDriftBps: number;
  affected: boolean;
  needsReview: boolean;
  maxSeverity: SeverityLevel | null;
  linkedFindingIds: string[];
  appliedReasons: string[];
  additionalFeeCents: number;
  targetMarginBidExTaxCents: number;
  targetMarginProfitCents: number;
  targetMarginDeltaVsBaselineBidCents: number;
  notes: string;
  sourceHash?: string;
  adjustmentStale?: boolean;
  calculationOverflow?: boolean;
}

export type ExternalStandardStatus =
  | 'verified_live'
  | 'retrieved_unverified'
  | 'offline_sample_fixture'
  | 'external_unverified';

export interface ExternalStandardEvidence {
  code: string;
  status: ExternalStandardStatus;
  title: string;
  url: string | null;
  fetchedAt: string | null;
  snippet: string;
  snippetSha256: string | null;
  clauseIds: string[];
  provider: 'tavily' | 'fixture' | 'none';
  errorMessage?: string;
}

export interface RiskItem {
  riskId: string;
  severity: SeverityLevel;
  category: ChangeType | 'external_standard' | 'span_validation' | 'review_queue';
  title: string;
  detail: string;
  clauseId: string;
  linkedLineIds: string[];
  status: 'open' | 'review_required' | 'mitigated';
  financialExposureCents: number;
}

export interface DocumentDigest {
  id: string;
  kind: DocumentKind;
  addendumSeq: number;
  title: string;
  reference: string;
  issuedDate: string;
  sha256: string;
  charCount: number;
  lineCount: number;
  clauseCount: number;
}

export interface SpanValidationReport {
  totalSpans: number;
  validSpans: number;
  invalidSpans: number;
  invalidDetails: string[];
}

export interface TraceSummary {
  currency: CurrencyCode;
  baselineCostCents: number;
  revisedCostCents: number;
  costDeltaCents: number;
  baselineBidExTaxCents: number;
  revisedBidExTaxCents: number;
  bidDeltaExTaxCents: number;
  baselineTaxCents: number;
  revisedTaxCents: number;
  revisedBidIncTaxCents: number;
  baselineMarginCents: number;
  revisedMarginCents: number;
  marginDriftBps: number;
  baselineMarginBps: number;
  revisedMarginBps: number;
  targetMarginBps: number;
  targetMarginBidExTaxCents: number;
  targetMarginProfitCents: number;
  targetMarginDeltaVsBaselineBidCents: number;
  totalLines: number;
  affectedLines: number;
  unitFlipCount: number;
  negatedMandateCount: number;
  chainedOverrideCount: number;
  freightTermCount: number;
  needsReviewCount: number;
  criticalCount: number;
  highCount: number;
  externalStandardsCount: number;
  externalVerifiedCount: number;
  latencyMs: number;
}

export type NebiusProviderAdapter = 'token_factory' | 'ai_cloud';

export interface IntegrationReport {
  engineMode:
    | 'deterministic-local'
    | 'server-deterministic'
    | 'server-nebius-token-factory'
    | 'server-nebius-ai-cloud'
    | 'server-tavily'
    | 'server-nebius-tavily';
  nebiusProvider?: NebiusProviderAdapter;
  selectedModel?: string | null;
  nebius: {
    requested: boolean;
    status: 'not_requested' | 'skipped_missing_key' | 'blocked_budget' | 'ok' | 'partial_review' | 'error';
    providerAdapter?: NebiusProviderAdapter;
    selectedModel?: string | null;
    fastModel: string | null;
    reasoningModel: string | null;
    findingsAccepted: number;
    findingsQuarantined: number;
    retriesUsed: number;
    message: string;
  };
  tavily: {
    requested: boolean;
    status: 'not_requested' | 'skipped_missing_key' | 'blocked_budget' | 'ok' | 'partial_unverified' | 'error';
    standardsChecked: number;
    standardsRetrieved?: number;
    standardsVerified: number;
    message: string;
  };
  providerTrace?: import('./providerTrace.ts').ProviderTraceSnapshot;
}

export interface CsvParseError {
  row: number;
  column: string;
  message: string;
}

export interface ExternalAiFindingInput {
  clauseId: string;
  documentId: string;
  addendumSeq: number;
  changeType: ChangeType;
  oldQuote: string;
  newQuote: string;
  oldStart?: number;
  oldEnd?: number;
  newStart?: number;
  newEnd?: number;
  summary: string;
  confidence: number;
  suggestedLineIds: string[];
  modelTier?: 'fast' | 'reasoning';
  providerAdapter?: NebiusProviderAdapter;
}

export interface TraceRequest {
  caseId: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: CurrencyCode;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqCsv: string;
  targetMarginBps?: number;
  reviewDecisions?: Record<string, ReviewDecision>;
  lineAdjustments?: Record<string, BoqLineAdjustment>;
  lookupStandards?: boolean;
  useNebius?: boolean;
  nebiusProvider?: NebiusProviderAdapter;
  selectedModel?: string;
  externalAiFindings?: ExternalAiFindingInput[];
  externalStandards?: ExternalStandardEvidence[];
  useOfflineSampleFixtures?: boolean;
}

export interface TraceResult {
  caseId: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: CurrencyCode;
  generatedAt: string;
  documents: DocumentDigest[];
  findings: ClauseFinding[];
  lines: RecostLineResult[];
  standards: ExternalStandardEvidence[];
  risks: RiskItem[];
  summary: TraceSummary;
  spanValidation: SpanValidationReport;
  csvErrors: CsvParseError[];
  integration: IntegrationReport;
}

export interface TenderCaseDefinition {
  id: string;
  shortLabel: string;
  title: string;
  buyer: string;
  jurisdiction: 'EU' | 'US';
  referenceCode: string;
  currency: CurrencyCode;
  submissionWindow: string;
  scenarioSummary: string;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqCsv: string;
  offlineStandardFixtures: ExternalStandardEvidence[];
}
