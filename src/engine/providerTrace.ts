import type { NebiusProviderAdapter, TenderDocumentInput } from './types.ts';

export const DEFAULT_NEBIUS_BASE_URL = 'https://api.tokenfactory.nebius.com/v1';
export const DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL = DEFAULT_NEBIUS_BASE_URL;
// Never invent an undocumented Nebius AI Cloud endpoint; operators must supply it explicitly in local .env.
export const DEFAULT_NEBIUS_AI_CLOUD_BASE_URL = '';
export const ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN = 'https://api.tokenfactory.nebius.com';
export const ALLOWED_TAVILY_ORIGIN = 'https://api.tavily.com';

export const DEFAULT_NEBIUS_FAST_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';
export const DEFAULT_NEBIUS_REASONING_MODEL = 'deepseek-ai/DeepSeek-R1';
export const NEBIUS_MODEL_NEMOTRON_CANDIDATE = 'nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B';
export const DEFAULT_TAVILY_URL = 'https://api.tavily.com/search';

export interface SelectableModelOption {
  id: string;
  label: string;
  modelId: string | null;
  tierNote: string;
  availability: 'pending_catalog_verification';
  availabilityNote: string;
  isCandidate: boolean;
}

export const SELECTABLE_MODEL_OPTIONS: readonly SelectableModelOption[] = [
  {
    id: 'tier_auto',
    label: 'Tier-routed default (fast < 2 addenda, reasoning >= 2)',
    modelId: null,
    tierNote: 'Uses configured fast or reasoning model ID',
    availability: 'pending_catalog_verification',
    availabilityNote: 'Placeholder defaults pending live GET /v1/models verification; availability unverified.',
    isCandidate: false,
  },
  {
    id: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
    label: 'NVIDIA Nemotron 3 Nano 30B A3B',
    modelId: NEBIUS_MODEL_NEMOTRON_CANDIDATE,
    tierNote: 'Explicit Nemotron candidate for previews and server requests',
    availability: 'pending_catalog_verification',
    availabilityNote: 'Listed by Nebius. Verify access and pricing for your endpoint before use.',
    isCandidate: true,
  },
  {
    id: DEFAULT_NEBIUS_FAST_MODEL,
    label: 'Llama 3.3 70B Instruct (placeholder fast)',
    modelId: DEFAULT_NEBIUS_FAST_MODEL,
    tierNote: 'Explicit fast-tier placeholder ID',
    availability: 'pending_catalog_verification',
    availabilityNote: 'Placeholder ID pending live catalog verification; availability unverified.',
    isCandidate: false,
  },
  {
    id: DEFAULT_NEBIUS_REASONING_MODEL,
    label: 'DeepSeek R1 (placeholder reasoning)',
    modelId: DEFAULT_NEBIUS_REASONING_MODEL,
    tierNote: 'Explicit reasoning-tier placeholder ID',
    availability: 'pending_catalog_verification',
    availabilityNote: 'Placeholder ID pending live catalog verification; availability unverified.',
    isCandidate: false,
  },
];

export const PROVIDER_ADAPTER_META: Record<
  NebiusProviderAdapter,
  {
    id: NebiusProviderAdapter;
    label: string;
    defaultBaseUrl: string;
    envApiKeyName: string;
    envBaseUrlName: string;
    envAllowedOriginsName: string | null;
    originPolicySummary: string;
  }
> = {
  token_factory: {
    id: 'token_factory',
    label: 'Nebius Token Factory',
    defaultBaseUrl: DEFAULT_NEBIUS_TOKEN_FACTORY_BASE_URL,
    envApiKeyName: 'NEBIUS_API_KEY',
    envBaseUrlName: 'NEBIUS_BASE_URL',
    envAllowedOriginsName: null,
    originPolicySummary: `Strict origin ${ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN} only, path /v1 or /v1/chat/completions, redirects prohibited.`,
  },
  ai_cloud: {
    id: 'ai_cloud',
    label: 'Nebius AI Cloud',
    defaultBaseUrl: DEFAULT_NEBIUS_AI_CLOUD_BASE_URL,
    envApiKeyName: 'NEBIUS_AI_CLOUD_API_KEY',
    envBaseUrlName: 'NEBIUS_AI_CLOUD_BASE_URL',
    envAllowedOriginsName: 'NEBIUS_AI_CLOUD_ALLOWED_ORIGINS',
    originPolicySummary:
      'No default URL assumed. Requires explicit NEBIUS_AI_CLOUD_BASE_URL and exact matching NEBIUS_AI_CLOUD_ALLOWED_ORIGINS on HTTPS *.nebius.com or *.nebius.ai (excluding api.tokenfactory.nebius.com), redirects prohibited.',
  },
};

export const MAX_STANDARDS_PER_REQUEST = 25;

// Shared cumulative USD hard ceiling across models, adapters, retries, restarts, and concurrent requests.
export const NANO_USD_PER_USD = 1_000_000_000n;
export const HARD_CEILING_USD_CAP_NANO = 1_000_000_000n; // Exact USD 1.00 hard ceiling.
export const DEFAULT_USD_HARD_CAP = '1.00';
export const HARD_CEILING_INPUT_USD_PER_1M_NANO = 100n * NANO_USD_PER_USD;
export const HARD_CEILING_OUTPUT_USD_PER_1M_NANO = 500n * NANO_USD_PER_USD;
export const HARD_CEILING_TAVILY_USD_PER_REQUEST_NANO = 1n * NANO_USD_PER_USD;

export interface ModelRateEntry {
  adapter: NebiusProviderAdapter;
  model: string;
  inputUsdPer1MNano: bigint;
  outputUsdPer1MNano: bigint;
  inputUsdPer1M: string;
  outputUsdPer1M: string;
}

export interface SerializedModelRateEntry {
  adapter: NebiusProviderAdapter;
  model: string;
  inputUsdPer1M: string;
  outputUsdPer1M: string;
}

export interface ParsedModelRates {
  valid: boolean;
  errors: string[];
  entries: Map<string, ModelRateEntry>;
}

export interface UsdBudgetSnapshot {
  valid: boolean;
  errors: string[];
  durable: boolean;
  ledgerState: 'ok' | 'corrupt' | 'unavailable' | 'in_memory_only';
  hardCapUsd: string;
  hardCapNanoUsd: string;
  spentUsd: string;
  spentNanoUsd: string;
  reservedUsd: string;
  reservedNanoUsd: string;
  remainingUsd: string;
  remainingNanoUsd: string;
  activeReservationCount: number;
  configuredModelRates: SerializedModelRateEntry[];
  tavilyUsdPerRequest: string | null;
  note: string;
}

// Fail-closed defaults: zero outbound provider calls unless explicitly configured on the server.
export const DEFAULT_NEBIUS_MAX_REQUESTS = 0;
export const DEFAULT_NEBIUS_MAX_TOKENS_BUDGET = 0;
export const DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS = 1200;
export const DEFAULT_TAVILY_MAX_REQUESTS = 0;

// Hard ceilings block accidental or excessive configuration values.
export const HARD_CEILING_NEBIUS_MAX_REQUESTS = 50;
export const HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET = 250_000;
export const HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS = 4_096;
export const HARD_CEILING_TAVILY_MAX_REQUESTS = 100;

export interface BudgetConfigInput {
  nebiusMaxRequests?: unknown;
  nebiusMaxTokensBudget?: unknown;
  nebiusMaxOutputTokens?: unknown;
  tavilyMaxRequests?: unknown;
}

export interface ResolvedBudgetConfig {
  valid: boolean;
  errors: string[];
  nebiusMaxRequests: number;
  nebiusMaxTokensBudget: number;
  nebiusMaxOutputTokens: number;
  tavilyMaxRequests: number;
  rawSources: {
    nebiusMaxRequests: 'default' | 'explicit' | 'invalid';
    nebiusMaxTokensBudget: 'default' | 'explicit' | 'invalid';
    nebiusMaxOutputTokens: 'default' | 'explicit' | 'invalid';
    tavilyMaxRequests: 'default' | 'explicit' | 'invalid';
  };
}

export interface BudgetSnapshot {
  valid: boolean;
  errors: string[];
  configured: {
    nebiusMaxRequests: number;
    nebiusMaxTokensBudget: number;
    nebiusMaxOutputTokens: number;
    tavilyMaxRequests: number;
  };
  used: {
    nebiusRequests: number;
    nebiusTokensCommitted: number;
    tavilyRequests: number;
  };
  reserved: {
    nebiusRequests: number;
    nebiusTokens: number;
    tavilyRequests: number;
  };
  remaining: {
    nebiusRequests: number;
    nebiusTokens: number;
    tavilyRequests: number;
  };
  note: string;
  usd?: UsdBudgetSnapshot;
}

export interface NebiusChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface NebiusChatRequestBody {
  model: string;
  temperature: 0;
  max_tokens: number;
  response_format: { type: 'json_object' };
  messages: NebiusChatMessage[];
}

export interface TavilySearchRequestBody {
  query: string;
  search_depth: 'basic';
  max_results: 2;
  include_answer: false;
}

export interface TokenEstimateBreakdown {
  totalChars: number;
  totalUtf8Bytes: number;
  messageCount: number;
  baseContentTokens: number;
  framingOverheadTokens: number;
  safetyMarginTokens: number;
  estimatedInputTokens: number;
  worstCaseInputTokens?: number;
  maxOutputTokens: number;
  totalReservedTokens: number;
  formulaSummary: string;
  isProviderPrice: false;
}

export interface ProviderReportedUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  overflowed?: boolean;
  rawMaxTokens?: string | null;
}

export type ProviderAttemptOutcome =
  | 'ok'
  | 'partial_review'
  | 'retrieved_unverified'
  | 'invalid_response'
  | 'http_error'
  | 'redirect_blocked'
  | 'network_error'
  | 'skipped_missing_key'
  | 'blocked_zero_cap'
  | 'blocked_invalid_budget'
  | 'blocked_request_limit'
  | 'blocked_token_budget'
  | 'blocked_usd_cap'
  | 'blocked_invalid_endpoint'
  | 'blocked_per_request_cap';

export interface ProviderTraceEntry {
  id: string;
  provider: 'nebius' | 'tavily';
  adapter?: NebiusProviderAdapter;
  operation: string;
  endpoint: string;
  method: 'POST';
  attemptNumber: number;
  isRetry: boolean;
  model: string | null;
  tier: 'fast' | 'reasoning' | null;
  standardCode: string | null;
  requestedAt: string;
  latencyMs: number;
  outboundAttempted: boolean;
  outcome: ProviderAttemptOutcome;
  httpStatus: number | null;
  estimatedInputTokens: number | null;
  worstCaseInputTokens?: number | null;
  maxOutputTokens: number | null;
  reservedTokens: number | null;
  committedTokens: number | null;
  reservedNanoUsd?: string | null;
  committedNanoUsd?: string | null;
  budgetReasonCode?: string | null;
  reportedUsage: ProviderReportedUsage | null;
  requestBody: NebiusChatRequestBody | TavilySearchRequestBody | null;
  message: string;
}

export interface ProviderTraceSnapshot {
  mode: 'server_live_trace';
  capturedAt: string;
  budget: BudgetSnapshot;
  attempts: ProviderTraceEntry[];
  totals: {
    outboundAttempts: number;
    blockedAttempts: number;
    skippedMissingKeyAttempts: number;
    nebiusOutboundAttempts: number;
    tavilyOutboundAttempts: number;
    reservedTokensThisTrace: number;
    committedTokensThisTrace: number;
    reportedTokensThisTrace: number | null;
  };
}

export interface OfflineTavilyPlanItem {
  code: string;
  clauseIds: string[];
  included: boolean;
  skipReason: string | null;
  endpoint: string;
  requestBody: TavilySearchRequestBody;
}

export interface OfflineProviderPreview {
  mode: 'offline_preview';
  nebius: {
    endpoint: string;
    tier: 'fast' | 'reasoning';
    model: string;
    maxOutputTokens: number;
    attempt1Body: NebiusChatRequestBody;
    attempt2RetryBody: NebiusChatRequestBody;
    attempt1Estimate: TokenEstimateBreakdown;
    attempt2RetryEstimate: TokenEstimateBreakdown;
    worstCaseTwoAttemptTokens: number;
  };
  tavily: {
    endpoint: string;
    totalStandardsDetected: number;
    plannedCount: number;
    overflowCount: number;
    items: OfflineTavilyPlanItem[];
  };
}

export type ReservationResult =
  | {
      ok: true;
      reservedTokens: number;
      finalize: (outcome: {
        outboundAttempted: boolean;
        reportedTotalTokens?: number | null;
      }) => { committedTokens: number };
    }
  | {
      ok: false;
      outcome: 'blocked_invalid_budget' | 'blocked_zero_cap' | 'blocked_request_limit' | 'blocked_token_budget';
      message: string;
    };

const UTF8_ENCODER = new TextEncoder();

function parseStrictBoundedInt(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  defaultValue: number,
): { ok: true; value: number; source: 'default' | 'explicit' } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: defaultValue, source: 'default' };
  }

  let num: number;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || !Number.isSafeInteger(raw) || Object.is(raw, -0)) {
      return {
        ok: false,
        error: `${label} must be a finite integer between ${min} and ${max}.`,
      };
    }
    num = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        error: `${label} must be a plain integer string between ${min} and ${max}.`,
      };
    }
    num = Number(trimmed);
    if (!Number.isSafeInteger(num)) {
      return {
        ok: false,
        error: `${label} exceeds safe integer bounds.`,
      };
    }
  } else {
    return {
      ok: false,
      error: `${label} must be a finite integer between ${min} and ${max}.`,
    };
  }

  if (num < min || num > max) {
    return {
      ok: false,
      error: `${label} (${num}) is outside allowed bounds [${min}, ${max}].`,
    };
  }
  return { ok: true, value: num, source: 'explicit' };
}

export function resolveBudgetConfig(input: BudgetConfigInput = {}): ResolvedBudgetConfig {
  const errors: string[] = [];

  const nebReq = parseStrictBoundedInt(
    input.nebiusMaxRequests,
    'NEBIUS_MAX_REQUESTS',
    0,
    HARD_CEILING_NEBIUS_MAX_REQUESTS,
    DEFAULT_NEBIUS_MAX_REQUESTS,
  );
  const nebTok = parseStrictBoundedInt(
    input.nebiusMaxTokensBudget,
    'NEBIUS_MAX_TOKENS_BUDGET',
    0,
    HARD_CEILING_NEBIUS_MAX_TOKENS_BUDGET,
    DEFAULT_NEBIUS_MAX_TOKENS_BUDGET,
  );
  const nebOut = parseStrictBoundedInt(
    input.nebiusMaxOutputTokens,
    'NEBIUS_MAX_OUTPUT_TOKENS',
    1,
    HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS,
    DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
  );
  const tavReq = parseStrictBoundedInt(
    input.tavilyMaxRequests,
    'TAVILY_MAX_REQUESTS',
    0,
    HARD_CEILING_TAVILY_MAX_REQUESTS,
    DEFAULT_TAVILY_MAX_REQUESTS,
  );

  if (!nebReq.ok) errors.push(nebReq.error);
  if (!nebTok.ok) errors.push(nebTok.error);
  if (!nebOut.ok) errors.push(nebOut.error);
  if (!tavReq.ok) errors.push(tavReq.error);

  const valid = errors.length === 0;
  // Fail closed: any single malformed limit forces every outbound cap to zero.
  return {
    valid,
    errors,
    nebiusMaxRequests: valid && nebReq.ok ? nebReq.value : 0,
    nebiusMaxTokensBudget: valid && nebTok.ok ? nebTok.value : 0,
    nebiusMaxOutputTokens: valid && nebOut.ok ? nebOut.value : DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
    tavilyMaxRequests: valid && tavReq.ok ? tavReq.value : 0,
    rawSources: {
      nebiusMaxRequests: nebReq.ok ? nebReq.source : 'invalid',
      nebiusMaxTokensBudget: nebTok.ok ? nebTok.source : 'invalid',
      nebiusMaxOutputTokens: nebOut.ok ? nebOut.source : 'invalid',
      tavilyMaxRequests: tavReq.ok ? tavReq.source : 'invalid',
    },
  };
}

/**
 * Non-USD in-memory helper retained for unit tests only.
 * Server adapters exclusively enforce DurableBudgetLedger with USD $1.00 caps and rate checks.
 */
export class ServerBudgetLedger {
  readonly config: ResolvedBudgetConfig;
  private nebiusRequestsUsed = 0;
  private nebiusRequestsReserved = 0;
  private nebiusTokensCommitted = 0;
  private nebiusTokensReserved = 0;
  private tavilyRequestsUsed = 0;
  private tavilyRequestsReserved = 0;

  constructor(config: ResolvedBudgetConfig) {
    this.config = config;
  }

  static createDefaultZero(): ServerBudgetLedger {
    return new ServerBudgetLedger(resolveBudgetConfig());
  }

  reserveNebiusAttempt(totalReservedTokens: number): ReservationResult {
    if (!this.config.valid) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        message: `Blocked pre-flight: invalid server budget configuration (${this.config.errors.join(' ')}).`,
      };
    }
    if (this.config.nebiusMaxRequests <= 0 || this.config.nebiusMaxTokensBudget <= 0) {
      return {
        ok: false,
        outcome: 'blocked_zero_cap',
        message: 'Blocked pre-flight: Nebius budget cap defaults to 0. Set finite NEBIUS_MAX_REQUESTS and NEBIUS_MAX_TOKENS_BUDGET on the server to enable outbound calls.',
      };
    }
    if (
      !Number.isFinite(totalReservedTokens) ||
      !Number.isInteger(totalReservedTokens) ||
      totalReservedTokens <= 0
    ) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        message: 'Blocked pre-flight: computed token reservation was invalid.',
      };
    }
    if (this.nebiusRequestsUsed + this.nebiusRequestsReserved + 1 > this.config.nebiusMaxRequests) {
      return {
        ok: false,
        outcome: 'blocked_request_limit',
        message: `Blocked pre-flight: Nebius request cap reached (${this.nebiusRequestsUsed} used, ${this.nebiusRequestsReserved} in-flight, cap ${this.config.nebiusMaxRequests}).`,
      };
    }
    if (
      this.nebiusTokensCommitted + this.nebiusTokensReserved + totalReservedTokens >
      this.config.nebiusMaxTokensBudget
    ) {
      return {
        ok: false,
        outcome: 'blocked_token_budget',
        message: `Blocked pre-flight: reserving ${totalReservedTokens} tokens exceeds Nebius token cap (${this.nebiusTokensCommitted} committed, ${this.nebiusTokensReserved} in-flight, cap ${this.config.nebiusMaxTokensBudget}).`,
      };
    }

    // Reserve synchronously before any await so concurrent calls cannot overspend.
    this.nebiusRequestsReserved += 1;
    this.nebiusTokensReserved += totalReservedTokens;
    let finalized = false;

    return {
      ok: true,
      reservedTokens: totalReservedTokens,
      finalize: ({ outboundAttempted, reportedTotalTokens }) => {
        if (finalized) {
          return { committedTokens: 0 };
        }
        finalized = true;
        this.nebiusRequestsReserved = Math.max(0, this.nebiusRequestsReserved - 1);
        this.nebiusTokensReserved = Math.max(0, this.nebiusTokensReserved - totalReservedTokens);

        if (!outboundAttempted) {
          return { committedTokens: 0 };
        }

        const safeReported =
          typeof reportedTotalTokens === 'number' &&
          Number.isFinite(reportedTotalTokens) &&
          reportedTotalTokens > 0 &&
          Number.isSafeInteger(Math.ceil(reportedTotalTokens))
            ? Math.ceil(reportedTotalTokens)
            : 0;
        // Charge at least the conservative reserve when outbound occurred so under-reported or missing usage cannot cause silent overspend.
        const committed = Math.max(totalReservedTokens, safeReported);
        const nextCommitted = this.nebiusTokensCommitted + committed;
        this.nebiusRequestsUsed += 1;
        this.nebiusTokensCommitted = Number.isSafeInteger(nextCommitted)
          ? nextCommitted
          : Number.MAX_SAFE_INTEGER;
        return { committedTokens: committed };
      },
    };
  }

  reserveTavilyRequest(): ReservationResult {
    if (!this.config.valid) {
      return {
        ok: false,
        outcome: 'blocked_invalid_budget',
        message: `Blocked pre-flight: invalid server budget configuration (${this.config.errors.join(' ')}).`,
      };
    }
    if (this.config.tavilyMaxRequests <= 0) {
      return {
        ok: false,
        outcome: 'blocked_zero_cap',
        message: 'Blocked pre-flight: Tavily request cap defaults to 0. Set finite TAVILY_MAX_REQUESTS on the server to enable outbound search queries.',
      };
    }
    if (this.tavilyRequestsUsed + this.tavilyRequestsReserved + 1 > this.config.tavilyMaxRequests) {
      return {
        ok: false,
        outcome: 'blocked_request_limit',
        message: `Blocked pre-flight: Tavily request cap reached (${this.tavilyRequestsUsed} used, ${this.tavilyRequestsReserved} in-flight, cap ${this.config.tavilyMaxRequests}).`,
      };
    }

    this.tavilyRequestsReserved += 1;
    let finalized = false;

    return {
      ok: true,
      reservedTokens: 0,
      finalize: ({ outboundAttempted }) => {
        if (finalized) {
          return { committedTokens: 0 };
        }
        finalized = true;
        this.tavilyRequestsReserved = Math.max(0, this.tavilyRequestsReserved - 1);
        if (outboundAttempted) {
          this.tavilyRequestsUsed += 1;
        }
        return { committedTokens: 0 };
      },
    };
  }

  snapshot(): BudgetSnapshot {
    const remainingNebiusRequests = Math.max(
      0,
      this.config.nebiusMaxRequests - this.nebiusRequestsUsed - this.nebiusRequestsReserved,
    );
    const remainingNebiusTokens = Math.max(
      0,
      this.config.nebiusMaxTokensBudget - this.nebiusTokensCommitted - this.nebiusTokensReserved,
    );
    const remainingTavilyRequests = Math.max(
      0,
      this.config.tavilyMaxRequests - this.tavilyRequestsUsed - this.tavilyRequestsReserved,
    );

    const nebiusZeroCap =
      this.config.nebiusMaxRequests === 0 || this.config.nebiusMaxTokensBudget === 0;
    const tavilyZeroCap = this.config.tavilyMaxRequests === 0;
    const allLiteralZero =
      this.config.nebiusMaxRequests === 0 &&
      this.config.nebiusMaxTokensBudget === 0 &&
      this.config.tavilyMaxRequests === 0;

    const note = !this.config.valid
      ? 'Invalid budget config detected. Server failed closed with all outbound caps forced to 0.'
      : allLiteralZero
        ? 'Default zero caps active. Server performs zero outbound provider calls until explicit finite limits are configured.'
        : nebiusZeroCap && tavilyZeroCap
          ? 'Zero effective caps active (Nebius requires both request and token caps above 0). Server performs zero outbound provider calls until explicit finite limits are configured.'
          : nebiusZeroCap
            ? 'Tavily cap is configured; Nebius fails closed because both request and token caps must be above 0.'
            : 'Server enforces request and conservative token caps atomically before every outbound attempt, including retries and per-standard queries.';

    return {
      valid: this.config.valid,
      errors: [...this.config.errors],
      configured: {
        nebiusMaxRequests: this.config.nebiusMaxRequests,
        nebiusMaxTokensBudget: this.config.nebiusMaxTokensBudget,
        nebiusMaxOutputTokens: this.config.nebiusMaxOutputTokens,
        tavilyMaxRequests: this.config.tavilyMaxRequests,
      },
      used: {
        nebiusRequests: this.nebiusRequestsUsed,
        nebiusTokensCommitted: this.nebiusTokensCommitted,
        tavilyRequests: this.tavilyRequestsUsed,
      },
      reserved: {
        nebiusRequests: this.nebiusRequestsReserved,
        nebiusTokens: this.nebiusTokensReserved,
        tavilyRequests: this.tavilyRequestsReserved,
      },
      remaining: {
        nebiusRequests: remainingNebiusRequests,
        nebiusTokens: remainingNebiusTokens,
        tavilyRequests: remainingTavilyRequests,
      },
      note,
    };
  }
}

export const REDACTED_ENDPOINT_LABEL = '[invalid endpoint URL redacted]';
export const UNCONFIGURED_AI_CLOUD_LABEL = '[unconfigured: set NEBIUS_AI_CLOUD_BASE_URL in local .env]';

const FORBIDDEN_RATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._\/:-]{0,127}$/;

export function hasControlChars(raw: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(raw);
}

export function isValidModelId(raw: unknown): raw is string {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed !== raw || trimmed.includes('..') || trimmed.includes('//')) {
    return false;
  }
  return MODEL_ID_RE.test(trimmed);
}

export function isAllowedProviderEndpoint(raw: string): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      return false;
    }
    if (parsed.protocol === 'https:') {
      return true;
    }
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

function isStrictChatCompletionsPath(pathname: string): boolean {
  return pathname === '/v1' || pathname === '/v1/' || pathname === '/v1/chat/completions';
}

export function normalizeAndValidateChatEndpoint(
  rawBaseUrl: string,
  validateEndpoint: (endpointUrl: string) => boolean,
): { ok: boolean; endpoint: string } {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed || hasControlChars(trimmed) || !validateEndpoint(trimmed)) {
    return { ok: false, endpoint: '' };
  }
  const parsed = new URL(trimmed);
  const path = parsed.pathname === '/v1/' ? '/v1' : parsed.pathname;
  const finalPath = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;
  const endpoint = `${parsed.origin}${finalPath}`;
  return { ok: validateEndpoint(endpoint), endpoint };
}

function isAllowedNebiusAiCloudHost(host: string): boolean {
  if (!host || host.length > 253) {
    return false;
  }
  const labels = host.split('.');
  if (labels.length < 3) {
    return false;
  }
  const labelRe = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (!labels.every((label) => labelRe.test(label))) {
    return false;
  }
  const isNebiusDomain = host.endsWith('.nebius.com') || host.endsWith('.nebius.ai');
  if (!isNebiusDomain) {
    return false;
  }
  const tokenFactoryHost = new URL(ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN).hostname;
  if (
    host === tokenFactoryHost ||
    host.endsWith(`.${tokenFactoryHost}`) ||
    host.endsWith('.tokenfactory.nebius.com') ||
    host === 'api.studio.nebius.ai' ||
    host.endsWith('.studio.nebius.ai') ||
    host === 'api.studio.nebius.com' ||
    host.endsWith('.studio.nebius.com')
  ) {
    return false;
  }
  return true;
}

export function isAllowedTokenFactoryEndpoint(raw: string): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== 'https:' ||
      parsed.origin !== ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      return false;
    }
    return isStrictChatCompletionsPath(parsed.pathname);
  } catch {
    return false;
  }
}

export function parseAiCloudAllowedOrigins(raw: unknown): {
  valid: boolean;
  origins: string[];
  errors: string[];
} {
  if (raw === undefined || raw === null) {
    return { valid: true, origins: [], errors: [] };
  }
  if (typeof raw !== 'string') {
    return {
      valid: false,
      origins: [],
      errors: ['NEBIUS_AI_CLOUD_ALLOWED_ORIGINS must be a comma-separated string of HTTPS origins.'],
    };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, origins: [], errors: [] };
  }
  const rawParts = trimmed.split(',');
  const origins: string[] = [];
  const errors: string[] = [];

  for (const rawPart of rawParts) {
    const part = rawPart.trim();
    if (!part) {
      errors.push('NEBIUS_AI_CLOUD_ALLOWED_ORIGINS must not contain empty comma-separated entries.');
      continue;
    }
    if (hasControlChars(part)) {
      errors.push('NEBIUS_AI_CLOUD_ALLOWED_ORIGINS contains control characters.');
      continue;
    }
    try {
      const parsed = new URL(part);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol !== 'https:' ||
        parsed.port !== '' ||
        parsed.username !== '' ||
        parsed.password !== '' ||
        parsed.search !== '' ||
        parsed.hash !== '' ||
        (parsed.pathname !== '' && parsed.pathname !== '/') ||
        !isAllowedNebiusAiCloudHost(host)
      ) {
        errors.push(
          'NEBIUS_AI_CLOUD_ALLOWED_ORIGINS entries must be exact HTTPS origins on *.nebius.com or *.nebius.ai (excluding tokenfactory and legacy studio hosts) with no path, credentials, query, or hash.',
        );
        continue;
      }
      if (!origins.includes(parsed.origin)) {
        origins.push(parsed.origin);
      }
    } catch {
      errors.push('NEBIUS_AI_CLOUD_ALLOWED_ORIGINS contains a malformed origin URL.');
    }
  }
  return { valid: errors.length === 0, origins: errors.length === 0 ? origins : [], errors };
}

export function isAllowedNebiusAiCloudEndpoint(
  raw: string,
  allowedOrigins: readonly string[],
): boolean {
  if (typeof raw !== 'string' || !Array.isArray(allowedOrigins) || allowedOrigins.length === 0) {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol !== 'https:' ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      !isAllowedNebiusAiCloudHost(host) ||
      !allowedOrigins.includes(parsed.origin)
    ) {
      return false;
    }
    return isStrictChatCompletionsPath(parsed.pathname);
  } catch {
    return false;
  }
}

export function isAllowedTavilyEndpoint(raw: string): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === ALLOWED_TAVILY_ORIGIN &&
      parsed.port === '' &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.search === '' &&
      parsed.hash === '' &&
      parsed.pathname === '/search'
    );
  } catch {
    return false;
  }
}

export function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive in ceilDivBigInt.');
  }
  if (numerator <= 0n) {
    return 0n;
  }
  return (numerator + denominator - 1n) / denominator;
}

export function parseUsdDecimalToNanoUsd(
  raw: unknown,
  label: string,
  options: { maxNano?: bigint; allowZero?: boolean } = {},
): { ok: true; nanoUsd: bigint; normalized: string } | { ok: false; error: string } {
  const maxNano = options.maxNano ?? HARD_CEILING_USD_CAP_NANO;
  const allowZero = options.allowZero === true;

  let text: string;
  if (typeof raw === 'string') {
    text = raw.trim();
  } else if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || Object.is(raw, -0)) {
      return { ok: false, error: `${label} must be a finite positive decimal USD value.` };
    }
    text = String(raw);
    if (/[eE]/.test(text)) {
      return { ok: false, error: `${label} must not use scientific notation.` };
    }
  } else {
    return { ok: false, error: `${label} must be a plain decimal USD string or number.` };
  }

  if (!/^\d+(?:\.\d{1,9})?$/.test(text)) {
    return {
      ok: false,
      error: `${label} must be a non-negative plain decimal USD value with at most 9 decimal places.`,
    };
  }
  const [wholeStr = '0', fracStr = ''] = text.split('.');
  const nanoUsd =
    BigInt(wholeStr) * NANO_USD_PER_USD + BigInt(fracStr.padEnd(9, '0'));
  if (!allowZero && nanoUsd <= 0n) {
    return { ok: false, error: `${label} must be strictly greater than 0.` };
  }
  if (nanoUsd < 0n || nanoUsd > maxNano) {
    return {
      ok: false,
      error: `${label} (${formatNanoUsd(nanoUsd)}) exceeds allowed hard ceiling (${formatNanoUsd(maxNano)}).`,
    };
  }
  return { ok: true, nanoUsd, normalized: formatNanoUsd(nanoUsd) };
}

export function formatNanoUsd(raw: bigint | number | string): string {
  let nano: bigint;
  try {
    nano = typeof raw === 'bigint' ? raw : BigInt(raw);
  } catch {
    return '$0.00';
  }
  const neg = nano < 0n;
  const abs = neg ? -nano : nano;
  const whole = abs / NANO_USD_PER_USD;
  const fracAll = (abs % NANO_USD_PER_USD).toString().padStart(9, '0');
  const trimmed = fracAll.replace(/0+$/, '');
  const frac = trimmed.length < 2 ? fracAll.slice(0, 2) : trimmed;
  return `${neg ? '-' : ''}$${whole.toString()}.${frac}`;
}

export function makeModelRateKey(adapter: NebiusProviderAdapter, model: string): string {
  return `${adapter}:${model}`;
}

export function parseModelRatesConfig(raw: unknown): ParsedModelRates {
  const entries = new Map<string, ModelRateEntry>();
  if (raw === undefined || raw === null) {
    return { valid: true, errors: [], entries };
  }
  let parsed: unknown;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { valid: true, errors: [], entries };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        valid: false,
        errors: ['PROVIDER_MODEL_RATES_JSON is not valid JSON. Unknown rates remain disabled.'],
        entries: new Map(),
      };
    }
  } else {
    parsed = raw;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      errors: ['PROVIDER_MODEL_RATES_JSON must be a JSON object keyed by "<adapter>:<model>".'],
      entries: new Map(),
    };
  }

  const errors: string[] = [];
  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_RATE_KEYS.has(key)) {
      errors.push(`Forbidden key "${key}" in model rates config.`);
      continue;
    }
    const colonIdx = key.indexOf(':');
    if (colonIdx <= 0) {
      errors.push(`Model rate key "${key}" must use explicit "<adapter>:<model>" format.`);
      continue;
    }
    const adapterRaw = key.slice(0, colonIdx);
    const model = key.slice(colonIdx + 1);
    if (adapterRaw !== 'token_factory' && adapterRaw !== 'ai_cloud') {
      errors.push(`Model rate key "${key}" has unsupported adapter "${adapterRaw}".`);
      continue;
    }
    if (!isValidModelId(model)) {
      errors.push(`Model rate key "${key}" has invalid model ID.`);
      continue;
    }
    const entryRaw = obj[key];
    if (!entryRaw || typeof entryRaw !== 'object' || Array.isArray(entryRaw)) {
      errors.push(`Model rate "${key}" must be an object with inputUsdPer1M and outputUsdPer1M.`);
      continue;
    }
    const record = entryRaw as Record<string, unknown>;
    const inCheck = parseUsdDecimalToNanoUsd(record['inputUsdPer1M'], `${key}.inputUsdPer1M`, {
      maxNano: HARD_CEILING_INPUT_USD_PER_1M_NANO,
      allowZero: false,
    });
    const outCheck = parseUsdDecimalToNanoUsd(record['outputUsdPer1M'], `${key}.outputUsdPer1M`, {
      maxNano: HARD_CEILING_OUTPUT_USD_PER_1M_NANO,
      allowZero: false,
    });
    if (!inCheck.ok) errors.push(inCheck.error);
    if (!outCheck.ok) errors.push(outCheck.error);
    if (inCheck.ok && outCheck.ok) {
      entries.set(key, {
        adapter: adapterRaw,
        model,
        inputUsdPer1MNano: inCheck.nanoUsd,
        outputUsdPer1MNano: outCheck.nanoUsd,
        inputUsdPer1M: inCheck.normalized,
        outputUsdPer1M: outCheck.normalized,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    entries: errors.length === 0 ? entries : new Map(),
  };
}

export function serializeModelRates(entries: Map<string, ModelRateEntry>): SerializedModelRateEntry[] {
  return [...entries.values()]
    .map((entry) => ({
      adapter: entry.adapter,
      model: entry.model,
      inputUsdPer1M: entry.inputUsdPer1M,
      outputUsdPer1M: entry.outputUsdPer1M,
    }))
    .sort((a, b) => `${a.adapter}:${a.model}`.localeCompare(`${b.adapter}:${b.model}`));
}

export function computeTokensCostNanoUsd(tokens: number | bigint, usdPer1MNano: bigint): bigint {
  let tokenBig: bigint;
  if (typeof tokens === 'bigint') {
    if (tokens < 0n) {
      throw new Error('Token count must be a non-negative integer.');
    }
    tokenBig = tokens;
  } else {
    if (!Number.isSafeInteger(tokens) || tokens < 0) {
      throw new Error('Token count must be a non-negative safe integer.');
    }
    tokenBig = BigInt(tokens);
  }
  if (tokenBig === 0n) {
    return 0n;
  }
  if (usdPer1MNano <= 0n) {
    throw new Error('Rate per 1M tokens must be strictly positive.');
  }
  return ceilDivBigInt(tokenBig * usdPer1MNano, 1_000_000n);
}

export function computeWorstCaseLlmCostNanoUsd(
  breakdown: TokenEstimateBreakdown,
  rate: ModelRateEntry,
): bigint {
  // Worst case assumes 1 token per UTF-8 byte plus framing/safety overhead plus full max_tokens output.
  const worstCaseIn =
    breakdown.worstCaseInputTokens ??
    breakdown.totalUtf8Bytes + breakdown.framingOverheadTokens + breakdown.safetyMarginTokens;
  const inputCost = computeTokensCostNanoUsd(worstCaseIn, rate.inputUsdPer1MNano);
  const outputCost = computeTokensCostNanoUsd(breakdown.maxOutputTokens, rate.outputUsdPer1MNano);
  return inputCost + outputCost;
}

export function computeReportedLlmCostNanoUsd(
  usage: ProviderReportedUsage | null,
  rate: ModelRateEntry,
): bigint {
  if (!usage) {
    return 0n;
  }
  const worstRate =
    rate.inputUsdPer1MNano >= rate.outputUsdPer1MNano
      ? rate.inputUsdPer1MNano
      : rate.outputUsdPer1MNano;
  if (usage.overflowed) {
    if (typeof usage.rawMaxTokens === 'string' && /^\d+$/.test(usage.rawMaxTokens)) {
      const overflowCost = computeTokensCostNanoUsd(BigInt(usage.rawMaxTokens), worstRate);
      return overflowCost > HARD_CEILING_USD_CAP_NANO ? overflowCost : HARD_CEILING_USD_CAP_NANO + 1n;
    }
    return HARD_CEILING_USD_CAP_NANO + 1n;
  }
  const hasPrompt = typeof usage.promptTokens === 'number' && Number.isSafeInteger(usage.promptTokens) && usage.promptTokens >= 0;
  const hasCompletion =
    typeof usage.completionTokens === 'number' &&
    Number.isSafeInteger(usage.completionTokens) &&
    usage.completionTokens >= 0;

  let splitCost = 0n;
  if (hasPrompt || hasCompletion) {
    const pCost = hasPrompt ? computeTokensCostNanoUsd(usage.promptTokens!, rate.inputUsdPer1MNano) : 0n;
    const cCost = hasCompletion
      ? computeTokensCostNanoUsd(usage.completionTokens!, rate.outputUsdPer1MNano)
      : 0n;
    splitCost = pCost + cCost;
  }

  let totalOnlyCost = 0n;
  if (typeof usage.totalTokens === 'number' && Number.isSafeInteger(usage.totalTokens) && usage.totalTokens > 0) {
    if (!hasPrompt || !hasCompletion) {
      // Price unsplit total tokens at the higher of input or output rate so cost is never understated.
      totalOnlyCost = computeTokensCostNanoUsd(usage.totalTokens, worstRate);
    } else {
      const accounted = usage.promptTokens! + usage.completionTokens!;
      if (usage.totalTokens > accounted) {
        const extraTokens = usage.totalTokens - accounted;
        totalOnlyCost = splitCost + computeTokensCostNanoUsd(extraTokens, worstRate);
      }
    }
  }

  return totalOnlyCost > splitCost ? totalOnlyCost : splitCost;
}

export function safeAdapterEndpointLabel(
  raw: string,
  policy: 'token_factory' | 'ai_cloud' | 'tavily',
  allowedOrigins: readonly string[] = [],
): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return REDACTED_ENDPOINT_LABEL;
  }
  if (policy === 'token_factory') {
    return isAllowedTokenFactoryEndpoint(trimmed) ? trimmed : REDACTED_ENDPOINT_LABEL;
  }
  if (policy === 'tavily') {
    return isAllowedTavilyEndpoint(trimmed) ? trimmed : REDACTED_ENDPOINT_LABEL;
  }
  return isAllowedNebiusAiCloudEndpoint(trimmed, allowedOrigins) ? trimmed : REDACTED_ENDPOINT_LABEL;
}

export function safeEndpointLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return REDACTED_ENDPOINT_LABEL;
  }
  if (isAllowedTokenFactoryEndpoint(trimmed) || isAllowedTavilyEndpoint(trimmed)) {
    return trimmed;
  }
  return REDACTED_ENDPOINT_LABEL;
}

export function normalizeNebiusEndpoint(baseUrl: string): string {
  const cleaned = (baseUrl ?? '').trim().replace(/\/+$/, '') || DEFAULT_NEBIUS_BASE_URL;
  if (!isAllowedProviderEndpoint(cleaned)) {
    return REDACTED_ENDPOINT_LABEL;
  }
  return cleaned.endsWith('/chat/completions') ? cleaned : `${cleaned}/chat/completions`;
}

export function selectNebiusModelTier(addendaCount: number): 'fast' | 'reasoning' {
  return addendaCount >= 2 ? 'reasoning' : 'fast';
}

export function buildNebiusSystemPrompt(tier: 'fast' | 'reasoning'): string {
  const focus =
    tier === 'reasoning'
      ? 'Focus on subtle indirect cross-references, chained addendum overrides, and footnote freight impacts.'
      : 'Extract concrete clause changes between baseline RFP and ordered addenda.';
  return [
    'You are AddendumTrace extraction engine. Never invent or calculate currency prices.',
    focus,
    'Return strict JSON only: {"findings":[{"clause_id":"C-1.1","document_id":"add1","addendum_seq":1,"change_type":"unit_flip|quantity_change|negated_mandate|freight_terms|deadline_change|warranty_or_bond|standard_reference|text_amendment","old_quote":"exact verbatim quote","new_quote":"exact verbatim quote","summary":"short neutral note","confidence":0.85,"suggested_line_ids":["BOQ-101"]}]}',
  ].join(' ');
}

export function buildNebiusUserContent(
  baseline: TenderDocumentInput,
  addenda: TenderDocumentInput[],
  boqLineIds: string[],
  isRetry = false,
): string {
  const basePayload = JSON.stringify({
    baseline: { id: baseline.id, reference: baseline.reference, text: baseline.text },
    addenda: addenda.map((doc) => ({
      id: doc.id,
      addendumSeq: doc.addendumSeq,
      reference: doc.reference,
      text: doc.text,
    })),
    boqLineIds,
  });
  return isRetry
    ? `${basePayload}\n\nRetry notice: previous reply was not valid strict JSON matching the findings array schema.`
    : basePayload;
}

export function buildNebiusChatRequestBody(params: {
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqLineIds: string[];
  model: string;
  tier: 'fast' | 'reasoning';
  maxOutputTokens: number;
  isRetry?: boolean;
}): NebiusChatRequestBody {
  const safeMaxTokens =
    Number.isInteger(params.maxOutputTokens) && params.maxOutputTokens >= 1
      ? Math.min(params.maxOutputTokens, HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS)
      : DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS;

  return {
    model: params.model,
    temperature: 0,
    max_tokens: safeMaxTokens,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: buildNebiusSystemPrompt(params.tier) },
      {
        role: 'user',
        content: buildNebiusUserContent(
          params.baseline,
          params.addenda,
          params.boqLineIds,
          Boolean(params.isRetry),
        ),
      },
    ],
  };
}

export function estimateNebiusPayloadTokens(payload: NebiusChatRequestBody): TokenEstimateBreakdown {
  let totalChars = 0;
  let totalUtf8Bytes = 0;
  let baseContentTokens = 0;
  let framingOverheadTokens = 16;

  for (const msg of payload.messages) {
    const roleBytes = UTF8_ENCODER.encode(msg.role).byteLength;
    const contentBytes = UTF8_ENCODER.encode(msg.content).byteLength;
    const combinedBytes = roleBytes + contentBytes;
    totalChars += msg.role.length + msg.content.length;
    totalUtf8Bytes += combinedBytes;
    baseContentTokens += Math.ceil(combinedBytes / 2);
    framingOverheadTokens += 12;
  }

  const rawEstimate = baseContentTokens + framingOverheadTokens;
  const safetyMarginTokens = Math.ceil(rawEstimate * 0.15) + 32;
  const estimatedInputTokens = rawEstimate + safetyMarginTokens;
  const worstCaseInputTokens = totalUtf8Bytes + framingOverheadTokens + safetyMarginTokens;
  const maxOutputTokens = payload.max_tokens;
  const totalReservedTokens = estimatedInputTokens + maxOutputTokens;

  return {
    totalChars,
    totalUtf8Bytes,
    messageCount: payload.messages.length,
    baseContentTokens,
    framingOverheadTokens,
    safetyMarginTokens,
    estimatedInputTokens,
    worstCaseInputTokens,
    maxOutputTokens,
    totalReservedTokens,
    formulaSummary: 'ceil(utf8Bytes / 2) + (12 per msg + 16) + ceil(15% margin + 32) + max_tokens',
    isProviderPrice: false,
  };
}

export function extractNebiusUsage(raw: unknown): ProviderReportedUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const usage = raw as Record<string, unknown>;
  const pickInt = (key: string): { value: number | null; overflowed: boolean; rawBig: bigint | null } => {
    const val = usage[key];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      return { value: null, overflowed: false, rawBig: null };
    }
    const ceiled = Math.ceil(val);
    if (!Number.isSafeInteger(ceiled)) {
      let rawBig: bigint | null = null;
      try {
        if (Number.isFinite(ceiled)) {
          rawBig = BigInt(ceiled);
        }
      } catch {
        rawBig = null;
      }
      return { value: null, overflowed: true, rawBig };
    }
    return { value: ceiled, overflowed: false, rawBig: BigInt(ceiled) };
  };
  const p = pickInt('prompt_tokens');
  const c = pickInt('completion_tokens');
  const t = pickInt('total_tokens');
  const promptTokens = p.value;
  const completionTokens = c.value;
  const totalRaw = t.value;

  let summed: number | null = null;
  let sumOverflowed = false;
  let maxBig: bigint | null = null;
  for (const candidate of [p.rawBig, c.rawBig, t.rawBig]) {
    if (candidate !== null && (maxBig === null || candidate > maxBig)) {
      maxBig = candidate;
    }
  }
  if (p.rawBig !== null || c.rawBig !== null) {
    const sumBig = (p.rawBig ?? 0n) + (c.rawBig ?? 0n);
    if (maxBig === null || sumBig > maxBig) {
      maxBig = sumBig;
    }
  }
  if (!p.overflowed && !c.overflowed && (promptTokens !== null || completionTokens !== null)) {
    const candidate = (promptTokens ?? 0) + (completionTokens ?? 0);
    if (Number.isSafeInteger(candidate)) {
      summed = candidate;
    } else {
      sumOverflowed = true;
    }
  }
  const overflowed = p.overflowed || c.overflowed || t.overflowed || sumOverflowed;
  const totalTokens =
    overflowed
      ? null
      : totalRaw !== null && summed !== null
        ? Math.max(totalRaw, summed)
        : (totalRaw ?? summed);

  if (promptTokens === null && completionTokens === null && totalTokens === null && !overflowed) {
    return null;
  }
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(overflowed ? { overflowed: true, rawMaxTokens: maxBig ? maxBig.toString() : null } : {}),
  };
}

export function buildTavilySearchQuery(standardCode: string): string {
  return `"${standardCode}" official standard specification amendment`;
}

export function buildTavilySearchRequestBody(standardCode: string): TavilySearchRequestBody {
  return {
    query: buildTavilySearchQuery(standardCode),
    search_depth: 'basic',
    max_results: 2,
    include_answer: false,
  };
}

export function planTavilyRequests(
  standards: Array<{ code: string; clauseIds: string[] }>,
  endpointUrl: string = DEFAULT_TAVILY_URL,
): {
  endpoint: string;
  totalStandardsDetected: number;
  plannedCount: number;
  overflowCount: number;
  items: OfflineTavilyPlanItem[];
} {
  const endpoint = safeEndpointLabel((endpointUrl ?? '').trim() || DEFAULT_TAVILY_URL);
  const items: OfflineTavilyPlanItem[] = standards.map((std, index) => {
    const included = index < MAX_STANDARDS_PER_REQUEST;
    return {
      code: std.code,
      clauseIds: [...std.clauseIds],
      included,
      skipReason: included
        ? null
        : `Exceeds per-request ceiling of ${MAX_STANDARDS_PER_REQUEST} standard lookups.`,
      endpoint,
      requestBody: buildTavilySearchRequestBody(std.code),
    };
  });
  const plannedCount = Math.min(standards.length, MAX_STANDARDS_PER_REQUEST);
  const overflowCount = Math.max(0, standards.length - MAX_STANDARDS_PER_REQUEST);

  return {
    endpoint,
    totalStandardsDetected: standards.length,
    plannedCount,
    overflowCount,
    items,
  };
}

export function buildOfflineProviderPreview(params: {
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqLineIds: string[];
  standards: Array<{ code: string; clauseIds: string[] }>;
  nebiusProvider?: NebiusProviderAdapter;
  nebiusBaseUrl?: string;
  aiCloudEndpointAllowed?: boolean;
  fastModel?: string;
  reasoningModel?: string;
  selectedModel?: string;
  maxOutputTokens?: number;
  tavilyEndpointUrl?: string;
}): OfflineProviderPreview {
  const provider = params.nebiusProvider ?? 'token_factory';
  const tier = selectNebiusModelTier(params.addenda.length);
  const fastModel = (params.fastModel ?? '').trim() || DEFAULT_NEBIUS_FAST_MODEL;
  const reasoningModel = (params.reasoningModel ?? '').trim() || DEFAULT_NEBIUS_REASONING_MODEL;
  const explicitModel =
    typeof params.selectedModel === 'string' && isValidModelId(params.selectedModel.trim())
      ? params.selectedModel.trim()
      : null;
  const model = explicitModel ?? (tier === 'reasoning' ? reasoningModel : fastModel);
  const maxOutputTokens =
    typeof params.maxOutputTokens === 'number' &&
    Number.isInteger(params.maxOutputTokens) &&
    params.maxOutputTokens >= 1
      ? Math.min(params.maxOutputTokens, HARD_CEILING_NEBIUS_MAX_OUTPUT_TOKENS)
      : DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS;

  const attempt1Body = buildNebiusChatRequestBody({
    baseline: params.baseline,
    addenda: params.addenda,
    boqLineIds: params.boqLineIds,
    model,
    tier,
    maxOutputTokens,
    isRetry: false,
  });
  const attempt2RetryBody = buildNebiusChatRequestBody({
    baseline: params.baseline,
    addenda: params.addenda,
    boqLineIds: params.boqLineIds,
    model,
    tier,
    maxOutputTokens,
    isRetry: true,
  });
  const attempt1Estimate = estimateNebiusPayloadTokens(attempt1Body);
  const attempt2RetryEstimate = estimateNebiusPayloadTokens(attempt2RetryBody);

  const rawBaseUrl = (params.nebiusBaseUrl ?? '').trim();
  let nebiusEndpoint: string;
  if (provider === 'ai_cloud') {
    if (!rawBaseUrl || rawBaseUrl === UNCONFIGURED_AI_CLOUD_LABEL) {
      nebiusEndpoint = UNCONFIGURED_AI_CLOUD_LABEL;
    } else if (params.aiCloudEndpointAllowed === false) {
      nebiusEndpoint = REDACTED_ENDPOINT_LABEL;
    } else {
      const normalized = rawBaseUrl.replace(/\/+$/, '');
      if (isAllowedProviderEndpoint(normalized)) {
        nebiusEndpoint = normalized.endsWith('/chat/completions')
          ? normalized
          : `${normalized}/chat/completions`;
      } else {
        nebiusEndpoint = REDACTED_ENDPOINT_LABEL;
      }
    }
  } else {
    nebiusEndpoint = normalizeNebiusEndpoint(rawBaseUrl || DEFAULT_NEBIUS_BASE_URL);
  }
  const tavilyEndpointUrl = (params.tavilyEndpointUrl ?? '').trim() || DEFAULT_TAVILY_URL;

  return {
    mode: 'offline_preview',
    nebius: {
      endpoint: nebiusEndpoint,
      tier,
      model,
      maxOutputTokens,
      attempt1Body,
      attempt2RetryBody,
      attempt1Estimate,
      attempt2RetryEstimate,
      worstCaseTwoAttemptTokens:
        attempt1Estimate.totalReservedTokens + attempt2RetryEstimate.totalReservedTokens,
    },
    tavily: planTavilyRequests(params.standards, tavilyEndpointUrl),
  };
}

export function summarizeTraceAttempts(
  attempts: ProviderTraceEntry[],
  budget: BudgetSnapshot,
  capturedAt: string,
): ProviderTraceSnapshot {
  let outboundAttempts = 0;
  let blockedAttempts = 0;
  let skippedMissingKeyAttempts = 0;
  let nebiusOutboundAttempts = 0;
  let tavilyOutboundAttempts = 0;
  let reservedTokensThisTrace = 0;
  let committedTokensThisTrace = 0;
  let reportedSum = 0;
  let anyReported = false;
  let reportedOverflow = false;

  for (const item of attempts) {
    if (item.outboundAttempted) {
      outboundAttempts += 1;
      if (item.provider === 'nebius') nebiusOutboundAttempts += 1;
      if (item.provider === 'tavily') tavilyOutboundAttempts += 1;
    } else if (item.outcome === 'skipped_missing_key') {
      skippedMissingKeyAttempts += 1;
    } else if (item.outcome.startsWith('blocked_')) {
      blockedAttempts += 1;
    }

    if (item.reservedTokens !== null) {
      reservedTokensThisTrace += item.reservedTokens;
    }
    if (item.committedTokens !== null) {
      committedTokensThisTrace += item.committedTokens;
    }
    const reportedTotal = item.reportedUsage?.totalTokens;
    if (reportedTotal !== null && reportedTotal !== undefined) {
      if (typeof reportedTotal === 'number' && Number.isSafeInteger(reportedTotal) && reportedTotal >= 0) {
        const nextSum = reportedSum + reportedTotal;
        if (Number.isSafeInteger(nextSum)) {
          reportedSum = nextSum;
          anyReported = true;
        } else {
          reportedOverflow = true;
        }
      } else {
        reportedOverflow = true;
      }
    }
  }

  return {
    mode: 'server_live_trace',
    capturedAt,
    budget,
    attempts,
    totals: {
      outboundAttempts,
      blockedAttempts,
      skippedMissingKeyAttempts,
      nebiusOutboundAttempts,
      tavilyOutboundAttempts,
      reservedTokensThisTrace,
      committedTokensThisTrace,
      reportedTokensThisTrace: anyReported && !reportedOverflow ? reportedSum : null,
    },
  };
}
