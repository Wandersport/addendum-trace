import { pathToFileURL } from 'node:url';
import { TENDER_CASES } from '../src/engine/cases.ts';
import { bidForTargetMarginCents, formatBps, formatCents } from '../src/engine/money.ts';
import {
  buildOfflineProviderPreview,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL,
  NEBIUS_MODEL_NEMOTRON_CANDIDATE,
  UNCONFIGURED_AI_CLOUD_LABEL,
} from '../src/engine/providerTrace.ts';
import { sha256Hex, verifyUnicodeSpan } from '../src/engine/sha256.ts';
import { traceTender } from '../src/engine/tracer.ts';
import type { ChangeType, CurrencyCode, NebiusProviderAdapter } from '../src/engine/types.ts';

export interface GoldenFindingExpectation {
  clauseId: string;
  changeType: ChangeType;
  linkedLineIds: readonly string[];
  newDocumentId: string;
  newStartLine: number;
  newStart: number;
  newEnd: number;
  newQuotePrefix: string;
  newSha256Prefix: string;
}

export interface GoldenMarginSweep {
  targetMarginBps: number;
  bidExTaxCents: number;
  profitCents: number;
  deltaVsBaselineBidCents: number;
}

export interface GoldenUnpricedLossLine {
  lineId: string;
  baselineCostCents: number;
  revisedCostCents: number;
  additionalFeeCents: number;
}

export interface GoldenCaseExpectation {
  caseId: string;
  currency: CurrencyCode;
  docCount: number;
  docSha256: Readonly<Record<string, string>>;
  lineCount: number;
  findingsCount: number;
  needsReviewCount: number;
  unitFlipCount: number;
  chainedOverrideCount: number;
  baselineCostCents: number;
  revisedCostCents: number;
  costDeltaCents: number;
  baselineBidExTaxCents: number;
  revisedBidExTaxCents: number;
  baselineTaxCents: number;
  revisedTaxCents: number;
  revisedBidIncTaxCents: number;
  baselineMarginCents: number;
  revisedMarginCents: number;
  baselineMarginBps: number;
  revisedMarginBps: number;
  marginDriftBps: number;
  targetMarginBidExTaxCents: number;
  aggregateFormulaTargetBidCents: number;
  targetMarginProfitCents: number;
  targetMarginDeltaVsBaselineBidCents: number;
  totalSpans: number;
  externalStandardsCount: number;
  externalStandardCodes: readonly string[];
  expectedFindings: readonly GoldenFindingExpectation[];
  unpricedLossLines: readonly GoldenUnpricedLossLine[];
  marginSweeps: readonly GoldenMarginSweep[];
  requireUtf8ByteExpansion?: boolean;
}

// Independent golden expectations derived directly from fictional case BoQ schedules and clauses.
// Unique span totals deduplicate repeated clause/chain references while validating priorEffectiveSpan.
export const GOLDEN_CASES: readonly GoldenCaseExpectation[] = [
  {
    caseId: 'eu-solar-microgrid',
    currency: 'EUR',
    docCount: 3,
    docSha256: {
      'base-eu-solar': 'f22107b67771b2eadf2acd0dee9ac0853d9d62dbc10252d3511d001d126f6f66',
      'add1-eu-solar': '890f378a7f8569973d3e121ba2e35a4e21a693c991eb3ea2c0a350bf4fdff917',
      'add2-eu-solar': '78377809fb9dd6b2773d370de0ffb3ecf5b4554cdc06b1987c7d401800e2938f',
    },
    lineCount: 7,
    findingsCount: 7,
    needsReviewCount: 3,
    unitFlipCount: 1,
    chainedOverrideCount: 1,
    baselineCostCents: 8_382_000,
    revisedCostCents: 46_405_000,
    costDeltaCents: 38_023_000,
    baselineBidExTaxCents: 10_825_000,
    revisedBidExTaxCents: 12_340_000,
    baselineTaxCents: 2_273_250,
    revisedTaxCents: 2_591_400,
    revisedBidIncTaxCents: 14_931_400,
    baselineMarginCents: 2_443_000,
    revisedMarginCents: -34_065_000,
    baselineMarginBps: 2257,
    revisedMarginBps: -27605,
    marginDriftBps: -29862,
    targetMarginBidExTaxCents: 59_931_551,
    aggregateFormulaTargetBidCents: 59_931_551,
    targetMarginProfitCents: 13_526_551,
    targetMarginDeltaVsBaselineBidCents: 49_106_551,
    totalSpans: 16,
    externalStandardsCount: 4,
    externalStandardCodes: ['ISO 9001', 'EN 62446-1:2016', 'IEC 60502-2', 'EN 62446-1:2016/A1:2018'],
    expectedFindings: [
      { clauseId: 'C-1.1', changeType: 'unit_flip', linkedLineIds: ['BOQ-101'], newDocumentId: 'add1-eu-solar', newStartLine: 4, newStart: 78, newEnd: 290, newQuotePrefix: '[C-1.1] (amends C-1.1) Armored H', newSha256Prefix: '890f378a7f856997' },
      { clauseId: 'C-1.2', changeType: 'quantity_change', linkedLineIds: ['BOQ-102'], newDocumentId: 'add1-eu-solar', newStartLine: 5, newStart: 291, newEnd: 432, newQuotePrefix: '[C-1.2] (amends C-1.2) String in', newSha256Prefix: '890f378a7f856997' },
      { clauseId: 'C-2.1', changeType: 'negated_mandate', linkedLineIds: ['BOQ-201'], newDocumentId: 'add1-eu-solar', newStartLine: 8, newStart: 478, newEnd: 659, newQuotePrefix: '[C-2.1] (amends C-2.1) Third-par', newSha256Prefix: '890f378a7f856997' },
      { clauseId: 'C-2.2', changeType: 'standard_reference', linkedLineIds: ['BOQ-202'], newDocumentId: 'add1-eu-solar', newStartLine: 9, newStart: 660, newEnd: 837, newQuotePrefix: '[C-2.2] (amends C-2.2) Commissio', newSha256Prefix: '890f378a7f856997' },
      { clauseId: 'C-3.1', changeType: 'warranty_or_bond', linkedLineIds: ['BOQ-301'], newDocumentId: 'add1-eu-solar', newStartLine: 12, newStart: 876, newEnd: 1075, newQuotePrefix: '[C-3.1] (amends C-3.1) Equipment', newSha256Prefix: '890f378a7f856997' },
      { clauseId: 'C-3.2', changeType: 'quantity_change', linkedLineIds: ['BOQ-302'], newDocumentId: 'add2-eu-solar', newStartLine: 4, newStart: 78, newEnd: 337, newQuotePrefix: '[C-3.2] (partially reverts Adden', newSha256Prefix: '78377809fb9dd6b2' },
      { clauseId: 'C-4.1', changeType: 'freight_terms', linkedLineIds: ['BOQ-401'], newDocumentId: 'add1-eu-solar', newStartLine: 16, newStart: 1253, newEnd: 1415, newQuotePrefix: '[FN-1] (footnote ref: C-4.1) Del', newSha256Prefix: '890f378a7f856997' },
    ],
    unpricedLossLines: [
      { lineId: 'BOQ-201', baselineCostCents: 0, revisedCostCents: 350_000, additionalFeeCents: 350_000 },
    ],
    marginSweeps: [
      { targetMarginBps: -500, bidExTaxCents: 44_195_238, profitCents: -2_209_762, deltaVsBaselineBidCents: 33_370_238 },
      { targetMarginBps: 0, bidExTaxCents: 46_405_000, profitCents: 0, deltaVsBaselineBidCents: 35_580_000 },
      { targetMarginBps: 2500, bidExTaxCents: 61_873_333, profitCents: 15_468_333, deltaVsBaselineBidCents: 51_048_333 },
      { targetMarginBps: 6000, bidExTaxCents: 116_012_500, profitCents: 69_607_500, deltaVsBaselineBidCents: 105_187_500 },
    ],
  },
  {
    caseId: 'us-water-telemetry',
    currency: 'USD',
    docCount: 4,
    docSha256: {
      'base-us-water': 'c60832f8b7be28dc48222cdc9b80f356c1c7470be549258807c14a025164432c',
      'add1-us-water': 'f8c8f5e5a80c03362b3cc5460cc0e644a244c5661cdf29eabcbefff2e423d35c',
      'add2-us-water': 'c2bb868c9547cae04ddb43f12233d20886e16506e458bebf0cb0944ecf57a36b',
      'add3-us-water': '3d1c3cca8d85901cea84db9a73b4d240b2aab6eced26a086bdddb4d82d986183',
    },
    lineCount: 7,
    findingsCount: 7,
    needsReviewCount: 5,
    unitFlipCount: 1,
    chainedOverrideCount: 1,
    baselineCostCents: 3_486_000,
    revisedCostCents: 12_505_000,
    costDeltaCents: 9_019_000,
    baselineBidExTaxCents: 4_600_400,
    revisedBidExTaxCents: 5_368_400,
    baselineTaxCents: 258_434,
    revisedTaxCents: 323_714,
    revisedBidIncTaxCents: 5_692_114,
    baselineMarginCents: 1_114_400,
    revisedMarginCents: -7_136_600,
    baselineMarginBps: 2422,
    revisedMarginBps: -13294,
    marginDriftBps: -15716,
    targetMarginBidExTaxCents: 16_501_715,
    aggregateFormulaTargetBidCents: 16_501_715,
    targetMarginProfitCents: 3_996_715,
    targetMarginDeltaVsBaselineBidCents: 11_901_315,
    totalSpans: 16,
    externalStandardsCount: 4,
    externalStandardCodes: ['UL 508A', 'NIST SP 800-82 Rev. 2', 'AWWA C900', 'NIST SP 800-82 Rev. 3'],
    expectedFindings: [
      { clauseId: 'C-1.1', changeType: 'unit_flip', linkedLineIds: ['US-101'], newDocumentId: 'add1-us-water', newStartLine: 4, newStart: 81, newEnd: 233, newQuotePrefix: '[C-1.1] (amends C-1.1) Type 316L', newSha256Prefix: 'f8c8f5e5a80c0336' },
      { clauseId: 'C-1.2', changeType: 'quantity_change', linkedLineIds: ['US-102'], newDocumentId: 'add2-us-water', newStartLine: 4, newStart: 81, newEnd: 318, newQuotePrefix: '[C-1.2] (partially reverts Adden', newSha256Prefix: 'c2bb868c9547cae0' },
      { clauseId: 'C-2.1', changeType: 'negated_mandate', linkedLineIds: ['US-201'], newDocumentId: 'add1-us-water', newStartLine: 8, newStart: 422, newEnd: 592, newQuotePrefix: '[C-2.1] (amends C-2.1) UL 508A i', newSha256Prefix: 'f8c8f5e5a80c0336' },
      { clauseId: 'C-2.2', changeType: 'standard_reference', linkedLineIds: ['US-202'], newDocumentId: 'add1-us-water', newStartLine: 9, newStart: 593, newEnd: 730, newQuotePrefix: '[C-2.2] (amends C-2.2) Network s', newSha256Prefix: 'f8c8f5e5a80c0336' },
      { clauseId: 'C-3.1', changeType: 'deadline_change', linkedLineIds: ['US-301'], newDocumentId: 'add1-us-water', newStartLine: 12, newStart: 772, newEnd: 890, newQuotePrefix: '[C-3.1] (amends C-3.1) Sealed li', newSha256Prefix: 'f8c8f5e5a80c0336' },
      { clauseId: 'C-4.1', changeType: 'freight_terms', linkedLineIds: ['US-401'], newDocumentId: 'add1-us-water', newStartLine: 15, newStart: 921, newEnd: 1087, newQuotePrefix: '[FN-1] (footnote ref: C-4.1) Fre', newSha256Prefix: 'f8c8f5e5a80c0336' },
      { clauseId: 'C-3.2', changeType: 'deadline_change', linkedLineIds: ['US-302'], newDocumentId: 'add3-us-water', newStartLine: 4, newStart: 80, newEnd: 176, newQuotePrefix: '[C-3.2] (amends C-3.2) Substatio', newSha256Prefix: '3d1c3cca8d85901c' },
    ],
    unpricedLossLines: [
      { lineId: 'US-201', baselineCostCents: 0, revisedCostCents: 420_000, additionalFeeCents: 420_000 },
    ],
    marginSweeps: [
      { targetMarginBps: -500, bidExTaxCents: 11_909_523, profitCents: -595_477, deltaVsBaselineBidCents: 7_309_123 },
      { targetMarginBps: 0, bidExTaxCents: 12_505_000, profitCents: 0, deltaVsBaselineBidCents: 7_904_600 },
      { targetMarginBps: 2500, bidExTaxCents: 16_673_333, profitCents: 4_168_333, deltaVsBaselineBidCents: 12_072_933 },
      { targetMarginBps: 6000, bidExTaxCents: 31_262_500, profitCents: 18_757_500, deltaVsBaselineBidCents: 26_662_100 },
    ],
  },
  {
    caseId: 'eu-hospital-hvac',
    currency: 'EUR',
    docCount: 3,
    docSha256: {
      'base-eu-hospital': '961253347deba1bd474c58acdc153e0a801c273bc808db442210da88337b2e3b',
      'add1-eu-hospital': '2de2933ac11bf6a83fe8acbf9b993fbd727efbdebc3f99a670363ac8c4e18f9b',
      'add2-eu-hospital': '3d8bec9294edaf7ce6e2554cef996f12d8f5ae5def1fd86d20f4dc397dd3f1b0',
    },
    lineCount: 6,
    findingsCount: 5,
    needsReviewCount: 4,
    unitFlipCount: 1,
    chainedOverrideCount: 1,
    baselineCostCents: 2_362_000,
    revisedCostCents: 12_309_000,
    costDeltaCents: 9_947_000,
    baselineBidExTaxCents: 3_052_000,
    revisedBidExTaxCents: 3_367_000,
    baselineTaxCents: 542_400,
    revisedTaxCents: 605_400,
    revisedBidIncTaxCents: 3_972_400,
    baselineMarginCents: 690_000,
    revisedMarginCents: -8_942_000,
    baselineMarginBps: 2261,
    revisedMarginBps: -26558,
    marginDriftBps: -28819,
    targetMarginBidExTaxCents: 15_905_156,
    aggregateFormulaTargetBidCents: 15_905_156,
    targetMarginProfitCents: 3_596_156,
    targetMarginDeltaVsBaselineBidCents: 12_853_156,
    totalSpans: 12,
    externalStandardsCount: 2,
    externalStandardCodes: ['EN 1822-1:2019', 'ISO 14644-1:2015'],
    expectedFindings: [
      { clauseId: 'C-1.1', changeType: 'unit_flip', linkedLineIds: ['HOSP-101'], newDocumentId: 'add1-eu-hospital', newStartLine: 4, newStart: 81, newEnd: 230, newQuotePrefix: '[C-1.1] (amends C-1.1) H14 low-p', newSha256Prefix: '2de2933ac11bf6a8' },
      { clauseId: 'C-1.2', changeType: 'quantity_change', linkedLineIds: ['HOSP-102'], newDocumentId: 'add2-eu-hospital', newStartLine: 4, newStart: 81, newEnd: 308, newQuotePrefix: '[C-1.2] (partially reverts Adden', newSha256Prefix: '3d8bec9294edaf7c' },
      { clauseId: 'C-2.1', changeType: 'negated_mandate', linkedLineIds: ['HOSP-201'], newDocumentId: 'add1-eu-hospital', newStartLine: 8, newStart: 398, newEnd: 568, newQuotePrefix: '[C-2.1] (amends C-2.1) BIM LOD 3', newSha256Prefix: '2de2933ac11bf6a8' },
      { clauseId: 'C-3.1', changeType: 'warranty_or_bond', linkedLineIds: ['HOSP-301'], newDocumentId: 'add1-eu-hospital', newStartLine: 11, newStart: 605, newEnd: 733, newQuotePrefix: '[C-3.1] (amends C-3.1) Contract ', newSha256Prefix: '2de2933ac11bf6a8' },
      { clauseId: 'C-4.1', changeType: 'freight_terms', linkedLineIds: ['HOSP-401'], newDocumentId: 'add1-eu-hospital', newStartLine: 14, newStart: 777, newEnd: 938, newQuotePrefix: '[FN-1] (footnote ref: C-4.1) Del', newSha256Prefix: '2de2933ac11bf6a8' },
    ],
    unpricedLossLines: [],
    marginSweeps: [
      { targetMarginBps: -500, bidExTaxCents: 11_722_858, profitCents: -586_142, deltaVsBaselineBidCents: 8_670_858 },
      { targetMarginBps: 0, bidExTaxCents: 12_309_000, profitCents: 0, deltaVsBaselineBidCents: 9_257_000 },
      { targetMarginBps: 2500, bidExTaxCents: 16_412_000, profitCents: 4_103_000, deltaVsBaselineBidCents: 13_360_000 },
      { targetMarginBps: 6000, bidExTaxCents: 30_772_500, profitCents: 18_463_500, deltaVsBaselineBidCents: 27_720_500 },
    ],
  },
  {
    caseId: 'es-municipal-energy-retrofit',
    currency: 'EUR',
    docCount: 3,
    docSha256: {
      'base-es-municipal': '9ac22348bedbaec0811c5435e809e32eae3a5675136d3cef59beb40ad2eaa453',
      'add1-es-municipal': 'c315e10fa6a40f20e2a3f748eb99f472144495b8f9aa1397bf819ec6479bec6d',
      'add2-es-municipal': '06f3e7aaddc7142e41f28df2ba9816d4ae59b9098205918bf50e567306b09384',
    },
    lineCount: 7,
    findingsCount: 7,
    needsReviewCount: 5,
    unitFlipCount: 1,
    chainedOverrideCount: 1,
    baselineCostCents: 13_885_000,
    revisedCostCents: 46_575_000,
    costDeltaCents: 32_690_000,
    baselineBidExTaxCents: 18_090_000,
    revisedBidExTaxCents: 20_990_000,
    baselineTaxCents: 3_740_100,
    revisedTaxCents: 4_349_100,
    revisedBidIncTaxCents: 25_339_100,
    baselineMarginCents: 4_205_000,
    revisedMarginCents: -25_585_000,
    baselineMarginBps: 2324,
    revisedMarginBps: -12189,
    marginDriftBps: -14513,
    // Sum of rounded per-line bids (60,676,134) differs by 1 cent from aggregate formula (60,676,133).
    targetMarginBidExTaxCents: 60_676_134,
    aggregateFormulaTargetBidCents: 60_676_133,
    targetMarginProfitCents: 14_101_134,
    targetMarginDeltaVsBaselineBidCents: 42_586_134,
    totalSpans: 16,
    externalStandardsCount: 4,
    externalStandardCodes: ['ISO 50001', 'EN 12464-1:2011', 'UNE-EN 13201-2:2016', 'EN 12464-1:2021'],
    expectedFindings: [
      { clauseId: 'C-1.1', changeType: 'unit_flip', linkedLineIds: ['LIC-101'], newDocumentId: 'add1-es-municipal', newStartLine: 4, newStart: 132, newEnd: 349, newQuotePrefix: '[C-1.1] (modifica C-1.1) Luminar', newSha256Prefix: 'c315e10fa6a40f20' },
      { clauseId: 'C-1.2', changeType: 'quantity_change', linkedLineIds: ['LIC-102'], newDocumentId: 'add2-es-municipal', newStartLine: 4, newStart: 132, newEnd: 393, newQuotePrefix: '[C-1.2] (revierte parcialmente A', newSha256Prefix: '06f3e7aaddc7142e' },
      { clauseId: 'C-2.1', changeType: 'negated_mandate', linkedLineIds: ['LIC-201'], newDocumentId: 'add1-es-municipal', newStartLine: 8, newStart: 593, newEnd: 779, newQuotePrefix: '[C-2.1] (modifica C-2.1) La cert', newSha256Prefix: 'c315e10fa6a40f20' },
      { clauseId: 'C-2.2', changeType: 'standard_reference', linkedLineIds: ['LIC-202'], newDocumentId: 'add1-es-municipal', newStartLine: 9, newStart: 780, newEnd: 930, newQuotePrefix: '[C-2.2] (modifica C-2.2) Los est', newSha256Prefix: 'c315e10fa6a40f20' },
      { clauseId: 'C-3.1', changeType: 'warranty_or_bond', linkedLineIds: ['LIC-301'], newDocumentId: 'add1-es-municipal', newStartLine: 12, newStart: 999, newEnd: 1141, newQuotePrefix: '[C-3.1] (modifica C-3.1) La fian', newSha256Prefix: 'c315e10fa6a40f20' },
      { clauseId: 'C-3.2', changeType: 'deadline_change', linkedLineIds: ['LIC-302'], newDocumentId: 'add1-es-municipal', newStartLine: 13, newStart: 1142, newEnd: 1260, newQuotePrefix: '[C-3.2] (modifica C-3.2) El plaz', newSha256Prefix: 'c315e10fa6a40f20' },
      { clauseId: 'C-4.1', changeType: 'freight_terms', linkedLineIds: ['LIC-401'], newDocumentId: 'add1-es-municipal', newStartLine: 16, newStart: 1317, newEnd: 1504, newQuotePrefix: '[FN-1] (nota al pie ref: C-4.1) ', newSha256Prefix: 'c315e10fa6a40f20' },
    ],
    unpricedLossLines: [
      { lineId: 'LIC-201', baselineCostCents: 0, revisedCostCents: 480_000, additionalFeeCents: 480_000 },
    ],
    marginSweeps: [
      { targetMarginBps: -500, bidExTaxCents: 44_357_144, profitCents: -2_217_856, deltaVsBaselineBidCents: 26_267_144 },
      { targetMarginBps: 0, bidExTaxCents: 46_575_000, profitCents: 0, deltaVsBaselineBidCents: 28_485_000 },
      { targetMarginBps: 2500, bidExTaxCents: 62_099_999, profitCents: 15_524_999, deltaVsBaselineBidCents: 44_009_999 },
      { targetMarginBps: 6000, bidExTaxCents: 116_437_500, profitCents: 69_862_500, deltaVsBaselineBidCents: 98_347_500 },
    ],
    requireUtf8ByteExpansion: true,
  },
];

export interface ModelTrackSpec {
  id: string;
  adapter: NebiusProviderAdapter;
  model: string;
  endpointStatus: string;
  availability: 'pending_catalog_verification';
}

export const MODEL_EVAL_TRACKS: readonly ModelTrackSpec[] = [
  {
    id: 'token_factory:llama-3.3-70b',
    adapter: 'token_factory',
    model: DEFAULT_NEBIUS_FAST_MODEL,
    endpointStatus: DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL,
    availability: 'pending_catalog_verification',
  },
  {
    id: 'token_factory:deepseek-r1',
    adapter: 'token_factory',
    model: DEFAULT_NEBIUS_REASONING_MODEL,
    endpointStatus: DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL,
    availability: 'pending_catalog_verification',
  },
  {
    id: 'token_factory:nemotron-3-nano-30b-a3b',
    adapter: 'token_factory',
    model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
    endpointStatus: DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL,
    availability: 'pending_catalog_verification',
  },
  {
    id: 'ai_cloud:nemotron-3-nano-30b-a3b',
    adapter: 'ai_cloud',
    model: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
    endpointStatus: UNCONFIGURED_AI_CLOUD_LABEL,
    availability: 'pending_catalog_verification',
  },
];

export interface DeterministicEvalRow {
  caseId: string;
  mode: 'OFFLINE_DETERMINISTIC';
  provenance: 'deterministic_local_engine';
  currency: CurrencyCode;
  passed: boolean;
  failures: string[];
  targetBidRoundingDiffCents: number;
  actual: {
    baselineCostCents: number;
    revisedCostCents: number;
    costDeltaCents: number;
    revisedMarginBps: number;
    targetMarginBidExTaxCents: number;
    aggregateFormulaTargetBidCents: number;
    findingsCount: number;
    needsReviewCount: number;
    unitFlipCount: number;
    chainedOverrideCount: number;
    validSpans: number;
    totalSpans: number;
    invalidSpans: number;
    externalStandardsCount: number;
    externalVerifiedCount: number;
    unpricedLossLineCount: number;
  };
}

export interface ModelPreviewEvalRow {
  caseId: string;
  trackId: string;
  adapter: NebiusProviderAdapter;
  model: string;
  mode: 'OFFLINE_PREVIEW_ONLY';
  executionStatus: 'NOT_EXECUTED_OFFLINE';
  provenance: 'shared_builder_request_preview; no_live_call; no_model_output';
  availability: 'pending_catalog_verification';
  endpointStatus: string;
  rateStatus: 'UNKNOWN_DISABLED';
  totalChars: number;
  totalUtf8Bytes: number;
  estimatedInputTokens: number;
  worstCaseInputTokens: number;
  maxOutputTokens: number;
  worstCaseReservedTokens: number;
  liveModelOutput: null;
  findingsAccepted: null;
  findingsQuarantined: null;
}

export interface NonBmpUnicodeCheckResult {
  passed: boolean;
  hasSurrogatePairExpansion: boolean;
  naiveUtf16MismatchConfirmed: boolean;
  verifiedSpanStart: number;
  verifiedSpanEnd: number;
  sha256Verified: boolean;
  failures: string[];
}

export interface EvalReport {
  schemaVersion: '1.0';
  mode: 'OFFLINE_ONLY';
  liveCallsExecuted: 0;
  ok: boolean;
  casesChecked: number;
  nonBmpUnicodeCheck: NonBmpUnicodeCheckResult;
  overrideAndAdjustmentCheckPassed: boolean;
  deterministicRows: DeterministicEvalRow[];
  modelPreviewRows: ModelPreviewEvalRow[];
  failures: string[];
}

function checkEqual(failures: string[], label: string, actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    failures.push(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function runNonBmpUnicodeCheck(fixedNow: string): NonBmpUnicodeCheckResult {
  const failures: string[] = [];
  const baseText = '# Non-BMP Fixture\n[C-1.1] Wrench 🔧 kit 𐐷 quantity 10 units priced per unit.';
  const addText = '# Addendum 1\n[C-1.1] (amends C-1.1) Wrench 🔧 kit 𐐷 quantity 15 units priced per unit.';
  const boqCsv = 'line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes\nNB-1,Tools,C-1.1,"Wrench kit",unit,10,10.00,15.00,0,false,"Non-BMP test"';

  const hasSurrogatePairExpansion =
    Array.from(baseText).length !== baseText.length &&
    Array.from(addText).length !== addText.length;
  if (!hasSurrogatePairExpansion) {
    failures.push('nonBmpUnicode: fixture texts must contain non-BMP characters.');
  }

  const res = traceTender(
    {
      caseId: 'eval-non-bmp-unicode',
      title: 'Non-BMP Unicode Fixture',
      buyer: 'Eval Harness',
      jurisdiction: 'EU',
      referenceCode: 'EVAL-NBMP-1',
      currency: 'EUR',
      baseline: { id: 'nbmp-base', kind: 'baseline', addendumSeq: 0, title: 'Base', reference: 'B0', issuedDate: '2027-01-01', text: baseText },
      addenda: [{ id: 'nbmp-add1', kind: 'addendum', addendumSeq: 1, title: 'Add1', reference: 'A1', issuedDate: '2027-01-02', text: addText }],
      boqCsv,
    },
    { nowIso: fixedNow },
  );

  const finding = res.findings[0];
  if (!finding) {
    failures.push('nonBmpUnicode: expected 1 finding.');
    return {
      passed: false,
      hasSurrogatePairExpansion,
      naiveUtf16MismatchConfirmed: false,
      verifiedSpanStart: 0,
      verifiedSpanEnd: 0,
      sha256Verified: false,
      failures,
    };
  }
  const span = finding.newSpan;
  const codePointOk = verifyUnicodeSpan(addText, span.start, span.end, span.quote);
  const naiveSlice = addText.slice(span.start, span.end);
  const naiveUtf16MismatchConfirmed = naiveSlice !== span.quote;
  const sha256Verified = span.sha256 === sha256Hex(addText);

  if (!codePointOk) failures.push('nonBmpUnicode: verifyUnicodeSpan failed on newSpan.');
  if (!naiveUtf16MismatchConfirmed) failures.push('nonBmpUnicode: expected UTF-16 slice to differ from code-point slice.');
  if (!sha256Verified) failures.push('nonBmpUnicode: sha256 mismatch on addText.');
  if (res.spanValidation.invalidSpans !== 0) failures.push('nonBmpUnicode: invalidSpans > 0.');

  return {
    passed: failures.length === 0,
    hasSurrogatePairExpansion,
    naiveUtf16MismatchConfirmed,
    verifiedSpanStart: span.start,
    verifiedSpanEnd: span.end,
    sha256Verified,
    failures,
  };
}

export function evaluateCases(
  goldens: readonly GoldenCaseExpectation[] = GOLDEN_CASES,
  options: { nowIso?: string } = {},
): EvalReport {
  const fixedNow = options.nowIso ?? '2027-01-01T00:00:00.000Z';
  const deterministicRows: DeterministicEvalRow[] = [];
  const modelPreviewRows: ModelPreviewEvalRow[] = [];
  const allFailures: string[] = [];

  for (const golden of goldens) {
    const def = TENDER_CASES.find((c) => c.id === golden.caseId);
    if (!def) {
      const msg = `${golden.caseId}: missing fictional tender case definition`;
      allFailures.push(msg);
      deterministicRows.push({
        caseId: golden.caseId,
        mode: 'OFFLINE_DETERMINISTIC',
        provenance: 'deterministic_local_engine',
        currency: golden.currency,
        passed: false,
        failures: [msg],
        targetBidRoundingDiffCents: 0,
        actual: {
          baselineCostCents: 0,
          revisedCostCents: 0,
          costDeltaCents: 0,
          revisedMarginBps: 0,
          targetMarginBidExTaxCents: 0,
          aggregateFormulaTargetBidCents: 0,
          findingsCount: 0,
          needsReviewCount: 0,
          unitFlipCount: 0,
          chainedOverrideCount: 0,
          validSpans: 0,
          totalSpans: 0,
          invalidSpans: 0,
          externalStandardsCount: 0,
          externalVerifiedCount: 0,
          unpricedLossLineCount: 0,
        },
      });
      continue;
    }

    const res = traceTender(
      {
        caseId: def.id,
        title: def.title,
        buyer: def.buyer,
        jurisdiction: def.jurisdiction,
        referenceCode: def.referenceCode,
        currency: def.currency,
        baseline: def.baseline,
        addenda: def.addenda,
        boqCsv: def.boqCsv,
        useNebius: false,
        lookupStandards: false,
        useOfflineSampleFixtures: false,
      },
      { nowIso: fixedNow },
    );

    const rowFailures: string[] = [];
    const docsTextById = new Map<string, string>([
      [def.baseline.id, def.baseline.text],
      ...def.addenda.map((d): [string, string] => [d.id, d.text]),
    ]);

    checkEqual(rowFailures, `${golden.caseId}.currency`, res.currency, golden.currency);
    checkEqual(rowFailures, `${golden.caseId}.csvErrors.length`, res.csvErrors.length, 0);
    checkEqual(rowFailures, `${golden.caseId}.documents.length`, res.documents.length, golden.docCount);
    for (const doc of res.documents) {
      const rawText = docsTextById.get(doc.id);
      const expectedHash = golden.docSha256[doc.id];
      if (rawText === undefined || !expectedHash) {
        rowFailures.push(`${golden.caseId}.docSha256.${doc.id}: missing golden or source text`);
      } else {
        checkEqual(rowFailures, `${golden.caseId}.docSha256.${doc.id}`, doc.sha256, expectedHash);
        checkEqual(rowFailures, `${golden.caseId}.docSha256.independent.${doc.id}`, sha256Hex(rawText), expectedHash);
      }
    }

    checkEqual(rowFailures, `${golden.caseId}.lines.length`, res.lines.length, golden.lineCount);
    checkEqual(rowFailures, `${golden.caseId}.findings.length`, res.findings.length, golden.findingsCount);
    checkEqual(rowFailures, `${golden.caseId}.needsReviewCount`, res.summary.needsReviewCount, golden.needsReviewCount);
    checkEqual(rowFailures, `${golden.caseId}.unitFlipCount`, res.summary.unitFlipCount, golden.unitFlipCount);
    checkEqual(rowFailures, `${golden.caseId}.chainedOverrideCount`, res.summary.chainedOverrideCount, golden.chainedOverrideCount);
    checkEqual(rowFailures, `${golden.caseId}.baselineCostCents`, res.summary.baselineCostCents, golden.baselineCostCents);
    checkEqual(rowFailures, `${golden.caseId}.revisedCostCents`, res.summary.revisedCostCents, golden.revisedCostCents);
    checkEqual(rowFailures, `${golden.caseId}.costDeltaCents`, res.summary.costDeltaCents, golden.costDeltaCents);
    checkEqual(rowFailures, `${golden.caseId}.baselineBidExTaxCents`, res.summary.baselineBidExTaxCents, golden.baselineBidExTaxCents);
    checkEqual(rowFailures, `${golden.caseId}.revisedBidExTaxCents`, res.summary.revisedBidExTaxCents, golden.revisedBidExTaxCents);
    checkEqual(rowFailures, `${golden.caseId}.baselineTaxCents`, res.summary.baselineTaxCents, golden.baselineTaxCents);
    checkEqual(rowFailures, `${golden.caseId}.revisedTaxCents`, res.summary.revisedTaxCents, golden.revisedTaxCents);
    checkEqual(rowFailures, `${golden.caseId}.revisedBidIncTaxCents`, res.summary.revisedBidIncTaxCents, golden.revisedBidIncTaxCents);
    checkEqual(rowFailures, `${golden.caseId}.baselineMarginCents`, res.summary.baselineMarginCents, golden.baselineMarginCents);
    checkEqual(rowFailures, `${golden.caseId}.revisedMarginCents`, res.summary.revisedMarginCents, golden.revisedMarginCents);
    checkEqual(rowFailures, `${golden.caseId}.baselineMarginBps`, res.summary.baselineMarginBps, golden.baselineMarginBps);
    checkEqual(rowFailures, `${golden.caseId}.revisedMarginBps`, res.summary.revisedMarginBps, golden.revisedMarginBps);
    checkEqual(rowFailures, `${golden.caseId}.marginDriftBps`, res.summary.marginDriftBps, golden.marginDriftBps);
    checkEqual(
      rowFailures,
      `${golden.caseId}.targetMarginBidExTaxCents`,
      res.summary.targetMarginBidExTaxCents,
      golden.targetMarginBidExTaxCents,
    );
    const computedAggTarget = bidForTargetMarginCents(
      res.summary.revisedCostCents,
      res.summary.targetMarginBps,
    );
    checkEqual(
      rowFailures,
      `${golden.caseId}.aggregateFormulaTargetBidCents`,
      computedAggTarget,
      golden.aggregateFormulaTargetBidCents,
    );
    checkEqual(
      rowFailures,
      `${golden.caseId}.targetMarginProfitCents`,
      res.summary.targetMarginProfitCents,
      golden.targetMarginProfitCents,
    );
    checkEqual(
      rowFailures,
      `${golden.caseId}.targetMarginDeltaVsBaselineBidCents`,
      res.summary.targetMarginDeltaVsBaselineBidCents,
      golden.targetMarginDeltaVsBaselineBidCents,
    );

    checkEqual(rowFailures, `${golden.caseId}.spanValidation.invalidSpans`, res.spanValidation.invalidSpans, 0);
    checkEqual(rowFailures, `${golden.caseId}.spanValidation.totalSpans`, res.spanValidation.totalSpans, golden.totalSpans);
    checkEqual(rowFailures, `${golden.caseId}.spanValidation.validSpans`, res.spanValidation.validSpans, golden.totalSpans);

    // Independently verify every emitted span via verifyUnicodeSpan and sha256Hex.
    const verifySpanIndependent = (
      span: { documentId: string; start: number; end: number; quote: string; sha256: string },
      label: string,
      allowEmpty: boolean,
    ) => {
      const text = docsTextById.get(span.documentId);
      if (text === undefined) {
        rowFailures.push(`${label}: unknown doc ${span.documentId}`);
        return;
      }
      checkEqual(rowFailures, `${label}.sha256`, span.sha256, sha256Hex(text));
      if (allowEmpty && span.quote === '' && span.start === 0 && span.end === 0) {
        return;
      }
      if (!verifyUnicodeSpan(text, span.start, span.end, span.quote)) {
        rowFailures.push(`${label}: independent verifyUnicodeSpan failed`);
      }
    };

    for (const f of res.findings) {
      verifySpanIndependent(f.oldSpan, `${golden.caseId}.${f.clauseId}.oldSpan`, true);
      verifySpanIndependent(f.newSpan, `${golden.caseId}.${f.clauseId}.newSpan`, false);
      if (f.priorEffectiveSpan) {
        verifySpanIndependent(f.priorEffectiveSpan, `${golden.caseId}.${f.clauseId}.priorEffectiveSpan`, false);
      }
      for (const step of f.chain) {
        verifySpanIndependent(step.oldSpan, `${golden.caseId}.${step.stepId}.oldSpan`, true);
        verifySpanIndependent(step.newSpan, `${golden.caseId}.${step.stepId}.newSpan`, false);
      }
    }

    for (const exp of golden.expectedFindings) {
      const matched = res.findings.find((f) => f.clauseId === exp.clauseId);
      if (!matched) {
        rowFailures.push(`${golden.caseId}.finding.${exp.clauseId}: missing`);
        continue;
      }
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.changeType`, matched.changeType, exp.changeType);
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.linkedLineIds`, matched.linkedLineIds.join(','), exp.linkedLineIds.join(','));
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.newSpan.documentId`, matched.newSpan.documentId, exp.newDocumentId);
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.newSpan.startLine`, matched.newSpan.startLine, exp.newStartLine);
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.newSpan.start`, matched.newSpan.start, exp.newStart);
      checkEqual(rowFailures, `${golden.caseId}.${exp.clauseId}.newSpan.end`, matched.newSpan.end, exp.newEnd);
      if (!matched.newSpan.quote.startsWith(exp.newQuotePrefix)) {
        rowFailures.push(`${golden.caseId}.${exp.clauseId}.newSpan.quote prefix mismatch`);
      }
      if (!matched.newSpan.sha256.startsWith(exp.newSha256Prefix)) {
        rowFailures.push(`${golden.caseId}.${exp.clauseId}.newSpan.sha256 prefix mismatch`);
      }
    }

    // Verify exact unpriced zero-revenue loss lines.
    const actualLossLines = res.lines.filter((l) => l.revisedMarginStatus === 'unpriced_loss');
    checkEqual(
      rowFailures,
      `${golden.caseId}.unpricedLossLines.count`,
      actualLossLines.length,
      golden.unpricedLossLines.length,
    );
    for (const expLoss of golden.unpricedLossLines) {
      const line = res.lines.find((l) => l.lineId === expLoss.lineId);
      if (!line) {
        rowFailures.push(`${golden.caseId}.lossLine.${expLoss.lineId}: missing`);
        continue;
      }
      checkEqual(rowFailures, `${golden.caseId}.lossLine.${expLoss.lineId}.status`, line.revisedMarginStatus, 'unpriced_loss');
      checkEqual(rowFailures, `${golden.caseId}.lossLine.${expLoss.lineId}.baselineCostCents`, line.baselineCostCents, expLoss.baselineCostCents);
      checkEqual(rowFailures, `${golden.caseId}.lossLine.${expLoss.lineId}.revisedCostCents`, line.revisedCostCents, expLoss.revisedCostCents);
      checkEqual(rowFailures, `${golden.caseId}.lossLine.${expLoss.lineId}.additionalFeeCents`, line.additionalFeeCents, expLoss.additionalFeeCents);
    }

    // Verify explicit targetMarginBps sweep values.
    for (const sw of golden.marginSweeps) {
      const swRes = traceTender(
        {
          caseId: def.id,
          title: def.title,
          buyer: def.buyer,
          jurisdiction: def.jurisdiction,
          referenceCode: def.referenceCode,
          currency: def.currency,
          baseline: def.baseline,
          addenda: def.addenda,
          boqCsv: def.boqCsv,
          targetMarginBps: sw.targetMarginBps,
        },
        { nowIso: fixedNow },
      );
      checkEqual(rowFailures, `${golden.caseId}.sweep(${sw.targetMarginBps}).targetMarginBps`, swRes.summary.targetMarginBps, sw.targetMarginBps);
      checkEqual(rowFailures, `${golden.caseId}.sweep(${sw.targetMarginBps}).bid`, swRes.summary.targetMarginBidExTaxCents, sw.bidExTaxCents);
      checkEqual(rowFailures, `${golden.caseId}.sweep(${sw.targetMarginBps}).profit`, swRes.summary.targetMarginProfitCents, sw.profitCents);
      checkEqual(rowFailures, `${golden.caseId}.sweep(${sw.targetMarginBps}).delta`, swRes.summary.targetMarginDeltaVsBaselineBidCents, sw.deltaVsBaselineBidCents);
    }

    checkEqual(
      rowFailures,
      `${golden.caseId}.externalStandardsCount`,
      res.summary.externalStandardsCount,
      golden.externalStandardsCount,
    );
    const actualCodes = res.standards.map((s) => s.code).sort().join('|');
    const expectedCodes = [...golden.externalStandardCodes].sort().join('|');
    checkEqual(rowFailures, `${golden.caseId}.externalStandardCodes`, actualCodes, expectedCodes);
    checkEqual(rowFailures, `${golden.caseId}.externalVerifiedCount`, res.summary.externalVerifiedCount, 0);
    checkEqual(rowFailures, `${golden.caseId}.engineMode`, res.integration.engineMode, 'deterministic-local');

    if (res.standards.some((std) => std.status !== 'external_unverified')) {
      rowFailures.push(`${golden.caseId}.standards: expected all standards external_unverified in offline mode`);
    }
    if (res.findings.some((finding) => finding.source !== 'deterministic')) {
      rowFailures.push(`${golden.caseId}.findings: expected all findings sourced deterministically in offline mode`);
    }

    deterministicRows.push({
      caseId: golden.caseId,
      mode: 'OFFLINE_DETERMINISTIC',
      provenance: 'deterministic_local_engine',
      currency: res.currency,
      passed: rowFailures.length === 0,
      failures: rowFailures,
      targetBidRoundingDiffCents: res.summary.targetMarginBidExTaxCents - computedAggTarget,
      actual: {
        baselineCostCents: res.summary.baselineCostCents,
        revisedCostCents: res.summary.revisedCostCents,
        costDeltaCents: res.summary.costDeltaCents,
        revisedMarginBps: res.summary.revisedMarginBps,
        targetMarginBidExTaxCents: res.summary.targetMarginBidExTaxCents,
        aggregateFormulaTargetBidCents: computedAggTarget,
        findingsCount: res.findings.length,
        needsReviewCount: res.summary.needsReviewCount,
        unitFlipCount: res.summary.unitFlipCount,
        chainedOverrideCount: res.summary.chainedOverrideCount,
        validSpans: res.spanValidation.validSpans,
        totalSpans: res.spanValidation.totalSpans,
        invalidSpans: res.spanValidation.invalidSpans,
        externalStandardsCount: res.summary.externalStandardsCount,
        externalVerifiedCount: res.summary.externalVerifiedCount,
        unpricedLossLineCount: actualLossLines.length,
      },
    });
    allFailures.push(...rowFailures);

    const boqLineIds = res.lines.map((line) => line.lineId);
    const stdRefs = res.standards.map((std) => ({ code: std.code, clauseIds: std.clauseIds }));

    for (const track of MODEL_EVAL_TRACKS) {
      const preview = buildOfflineProviderPreview({
        baseline: def.baseline,
        addenda: def.addenda,
        boqLineIds,
        standards: stdRefs,
        nebiusProvider: track.adapter,
        nebiusBaseUrl:
          track.adapter === 'token_factory' ? DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL : undefined,
        selectedModel: track.model,
      });
      const est = preview.nebius.attempt1Estimate;
      const worstIn =
        est.worstCaseInputTokens ?? est.totalUtf8Bytes + est.framingOverheadTokens + est.safetyMarginTokens;
      const worstReserved = worstIn + est.maxOutputTokens;

      if (preview.nebius.attempt1Body.model !== track.model) {
        allFailures.push(`${golden.caseId}.${track.id}: preview model mismatch`);
      }
      if (preview.nebius.attempt1Body.temperature !== 0) {
        allFailures.push(`${golden.caseId}.${track.id}: preview temperature must be 0`);
      }
      if (est.isProviderPrice !== false) {
        allFailures.push(`${golden.caseId}.${track.id}: token estimate must not claim provider pricing`);
      }
      if (track.adapter === 'ai_cloud' && preview.nebius.endpoint !== UNCONFIGURED_AI_CLOUD_LABEL) {
        allFailures.push(`${golden.caseId}.${track.id}: unconfigured AI Cloud preview must preserve unconfigured label`);
      }
      if (golden.requireUtf8ByteExpansion && est.totalUtf8Bytes <= est.totalChars) {
        allFailures.push(`${golden.caseId}.${track.id}: expected UTF-8 byte count > char count on Spanish case`);
      }

      modelPreviewRows.push({
        caseId: golden.caseId,
        trackId: track.id,
        adapter: track.adapter,
        model: track.model,
        mode: 'OFFLINE_PREVIEW_ONLY',
        executionStatus: 'NOT_EXECUTED_OFFLINE',
        provenance: 'shared_builder_request_preview; no_live_call; no_model_output',
        availability: track.availability,
        endpointStatus: track.endpointStatus,
        rateStatus: 'UNKNOWN_DISABLED',
        totalChars: est.totalChars,
        totalUtf8Bytes: est.totalUtf8Bytes,
        estimatedInputTokens: est.estimatedInputTokens,
        worstCaseInputTokens: worstIn,
        maxOutputTokens: est.maxOutputTokens,
        worstCaseReservedTokens: worstReserved,
        liveModelOutput: null,
        findingsAccepted: null,
        findingsQuarantined: null,
      });
    }
  }

  // Exercise non-BMP Unicode code-point span verification inside eval.
  const nonBmpUnicodeCheck = runNonBmpUnicodeCheck(fixedNow);
  allFailures.push(...nonBmpUnicodeCheck.failures);

  // Exercise reviewDecisions and lineAdjustments determinism.
  const esDef = TENDER_CASES.find((c) => c.id === 'es-municipal-energy-retrofit');
  let overrideAndAdjustmentCheckPassed = false;
  if (esDef) {
    const baseEs = traceTender(
      {
        caseId: esDef.id,
        title: esDef.title,
        buyer: esDef.buyer,
        jurisdiction: esDef.jurisdiction,
        referenceCode: esDef.referenceCode,
        currency: esDef.currency,
        baseline: esDef.baseline,
        addenda: esDef.addenda,
        boqCsv: esDef.boqCsv,
      },
      { nowIso: fixedNow },
    );
    const feeFinding = baseEs.findings.find((f) => f.clauseId === 'C-2.1');
    const adjLine = baseEs.lines.find((l) => l.lineId === 'LIC-401');
    if (feeFinding && adjLine) {
      const adjusted = traceTender(
        {
          caseId: esDef.id,
          title: esDef.title,
          buyer: esDef.buyer,
          jurisdiction: esDef.jurisdiction,
          referenceCode: esDef.referenceCode,
          currency: esDef.currency,
          baseline: esDef.baseline,
          addenda: esDef.addenda,
          boqCsv: esDef.boqCsv,
          reviewDecisions: {
            [feeFinding.findingId]: {
              findingId: feeFinding.findingId,
              status: 'no_impact',
              note: 'Eval waiver',
              decidedAt: fixedNow,
              basisHash: feeFinding.sourceHash,
            },
          },
          lineAdjustments: {
            'LIC-401': {
              additionalFeeCents: 150_000,
              note: 'Eval crane fee',
              basisHash: adjLine.sourceHash,
            },
          },
        },
        { nowIso: fixedNow },
      );
      const expectedCost = baseEs.summary.revisedCostCents - 480_000 + 150_000;
      if (adjusted.summary.revisedCostCents === expectedCost) {
        overrideAndAdjustmentCheckPassed = true;
      } else {
        allFailures.push(
          `es-municipal-energy-retrofit.overrideAndAdjustment: expected ${expectedCost}, got ${adjusted.summary.revisedCostCents}`,
        );
      }
    } else {
      allFailures.push('es-municipal-energy-retrofit.overrideAndAdjustment: missing expected finding or line');
    }
  }

  return {
    schemaVersion: '1.0',
    mode: 'OFFLINE_ONLY',
    liveCallsExecuted: 0,
    ok: allFailures.length === 0,
    casesChecked: goldens.length,
    nonBmpUnicodeCheck,
    overrideAndAdjustmentCheckPassed,
    deterministicRows,
    modelPreviewRows,
    failures: allFailures,
  };
}

export function formatEvalReport(report: EvalReport): string {
  const lines: string[] = [];
  lines.push('AddendumTrace Reproducible Evaluation (OFFLINE_ONLY, liveCallsExecuted: 0)');
  lines.push('No live model or search calls were run. Candidate model rows report preview telemetry only.');
  lines.push('');
  lines.push('1. Deterministic Offline Golden Matrix (independent goldens, unique verified spans)');
  lines.push(
    'CASE                          | STATUS | BASE COST     | REVISED COST  | MARGIN    | TARGET BID    | SPANS | FLIP | CHAIN | REVIEW | LOSS | STD_VER',
  );
  for (const row of report.deterministicRows) {
    const a = row.actual;
    lines.push(
      [
        row.caseId.padEnd(29),
        (row.passed ? 'PASS' : 'FAIL').padEnd(6),
        formatCents(a.baselineCostCents, row.currency).padEnd(13),
        formatCents(a.revisedCostCents, row.currency).padEnd(13),
        formatBps(a.revisedMarginBps).padEnd(9),
        formatCents(a.targetMarginBidExTaxCents, row.currency).padEnd(13),
        `${a.validSpans}/${a.totalSpans}`.padEnd(5),
        String(a.unitFlipCount).padEnd(4),
        String(a.chainedOverrideCount).padEnd(5),
        String(a.needsReviewCount).padEnd(6),
        String(a.unpricedLossLineCount).padEnd(4),
        `${a.externalVerifiedCount}/${a.externalStandardsCount}`,
      ].join(' | '),
    );
    if (row.targetBidRoundingDiffCents !== 0) {
      lines.push(
        `  Note (${row.caseId}): sum-of-lines target bid (${formatCents(a.targetMarginBidExTaxCents, row.currency)}) differs by ${formatCents(Math.abs(row.targetBidRoundingDiffCents), row.currency)} from aggregate formula (${formatCents(a.aggregateFormulaTargetBidCents, row.currency)}).`,
      );
    }
  }
  lines.push('');
  lines.push(
    `Non-BMP Unicode span check: ${report.nonBmpUnicodeCheck.passed ? 'PASS' : 'FAIL'} (surrogate-pair expansion: ${report.nonBmpUnicodeCheck.hasSurrogatePairExpansion}, UTF-16 slice mismatch confirmed: ${report.nonBmpUnicodeCheck.naiveUtf16MismatchConfirmed}, SHA-256 verified: ${report.nonBmpUnicodeCheck.sha256Verified})`,
  );
  lines.push(
    `Review decision & manual adjustment check: ${report.overrideAndAdjustmentCheckPassed ? 'PASS' : 'FAIL'}`,
  );

  lines.push('');
  lines.push('2. Side-by-Side Candidate Model & Adapter Provenance (OFFLINE_PREVIEW_ONLY, NOT_EXECUTED)');
  lines.push(
    'CASE                          | ADAPTER       | MODEL                                   | EXEC STATUS          | UTF8 B | WORST IN | MAX OUT | RATE STATUS      | OUTPUT',
  );
  for (const row of report.modelPreviewRows) {
    lines.push(
      [
        row.caseId.padEnd(29),
        row.adapter.padEnd(13),
        row.model.padEnd(39),
        row.executionStatus.padEnd(20),
        String(row.totalUtf8Bytes).padEnd(6),
        String(row.worstCaseInputTokens).padEnd(8),
        String(row.maxOutputTokens).padEnd(7),
        row.rateStatus.padEnd(16),
        'none (offline)',
      ].join(' | '),
    );
  }

  lines.push('');
  if (report.ok) {
    lines.push(`RESULT: PASS (${report.casesChecked}/${report.casesChecked} golden cases exact, 0 regressions, 0 live calls).`);
  } else {
    lines.push(`RESULT: FAIL (${report.failures.length} regression(s) detected):`);
    for (const fail of report.failures) {
      lines.push(`  - ${fail}`);
    }
  }
  return lines.join('\n');
}

const isDirectEntry =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  const wantsJson = process.argv.includes('--json');
  const report = evaluateCases();
  if (wantsJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatEvalReport(report)}\n`);
  }
  process.exit(report.ok ? 0 : 1);
}
