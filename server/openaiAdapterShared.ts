import {
  buildNebiusChatRequestBody,
  DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS,
  estimateNebiusPayloadTokens,
  extractNebiusUsage,
  hasControlChars,
  isValidModelId,
  normalizeAndValidateChatEndpoint,
  REDACTED_ENDPOINT_LABEL,
  selectNebiusModelTier,
  type ProviderAttemptOutcome,
  type ProviderReportedUsage,
  type ProviderTraceEntry,
} from '../src/engine/providerTrace.ts';
import type {
  ChangeType,
  ExternalAiFindingInput,
  NebiusProviderAdapter,
  TenderDocumentInput,
} from '../src/engine/types.ts';
import { DurableBudgetLedger } from './durableLedger.ts';

const MAX_FINDINGS = 100;
const MAX_SUGGESTED_LINES = 50;
const MAX_QUOTE_CHARS = 4000;
const MAX_ID_CHARS = 128;

const VALID_CHANGE_TYPES = new Set<ChangeType>([
  'unit_flip',
  'quantity_change',
  'negated_mandate',
  'freight_terms',
  'deadline_change',
  'warranty_or_bond',
  'standard_reference',
  'text_amendment',
]);

export interface OpenAiExtractionConfig {
  apiKey?: string;
  baseUrl?: string;
  fastModel?: string;
  reasoningModel?: string;
  selectedModel?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  durableLedger?: DurableBudgetLedger;
  nowIso?: () => string;
}

export interface OpenAiExtractionResult {
  status: 'skipped_missing_key' | 'blocked_budget' | 'ok' | 'partial_review' | 'error';
  providerAdapter: NebiusProviderAdapter;
  selectedModel: string;
  fastModel: string | null;
  reasoningModel: string | null;
  findings: ExternalAiFindingInput[];
  findingsAccepted: number;
  findingsQuarantined: number;
  retriesUsed: number;
  message: string;
  trace: ProviderTraceEntry[];
}

interface RawCandidate {
  clause_id?: unknown;
  document_id?: unknown;
  addendum_seq?: unknown;
  change_type?: unknown;
  old_quote?: unknown;
  new_quote?: unknown;
  summary?: unknown;
  confidence?: unknown;
  suggested_line_ids?: unknown;
}

function parseJsonStrict(content: string): { findings: RawCandidate[] } | null {
  const trimmed = content.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    const parsed: unknown = JSON.parse(unwrapped);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const obj = parsed as { findings?: unknown };
    if (!Array.isArray(obj.findings)) {
      return null;
    }
    return { findings: obj.findings as RawCandidate[] };
  } catch {
    return null;
  }
}

function validateAndNormalizeCandidates(
  rawFindings: RawCandidate[],
  baselineText: string,
  docsById: Map<string, TenderDocumentInput>,
  tier: 'fast' | 'reasoning',
  adapter: NebiusProviderAdapter,
): {
  findings: ExternalAiFindingInput[];
  accepted: number;
  quarantined: number;
} {
  const output: ExternalAiFindingInput[] = [];
  let accepted = 0;
  let quarantined = 0;

  const bounded = rawFindings.slice(0, MAX_FINDINGS);
  if (rawFindings.length > MAX_FINDINGS) {
    quarantined += rawFindings.length - MAX_FINDINGS;
  }

  for (const item of bounded) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.clause_id !== 'string' ||
      typeof item.document_id !== 'string' ||
      typeof item.new_quote !== 'string' ||
      typeof item.summary !== 'string'
    ) {
      quarantined += 1;
      continue;
    }

    const clauseId = item.clause_id.trim();
    const documentId = item.document_id.trim();
    const summary = item.summary.trim().slice(0, 400);
    if (
      !clauseId ||
      clauseId.length > MAX_ID_CHARS ||
      !documentId ||
      documentId.length > MAX_ID_CHARS ||
      item.new_quote.length > MAX_QUOTE_CHARS
    ) {
      quarantined += 1;
      continue;
    }

    const changeTypeRaw = typeof item.change_type === 'string' ? item.change_type : 'text_amendment';
    const changeType: ChangeType = VALID_CHANGE_TYPES.has(changeTypeRaw as ChangeType)
      ? (changeTypeRaw as ChangeType)
      : 'text_amendment';
    const oldQuote =
      typeof item.old_quote === 'string' ? item.old_quote.slice(0, MAX_QUOTE_CHARS) : '';
    const newQuote = item.new_quote;
    const confidence =
      typeof item.confidence === 'number' && Number.isFinite(item.confidence)
        ? Math.max(0, Math.min(1, item.confidence))
        : 0.5;
    const suggestedLineIds = Array.isArray(item.suggested_line_ids)
      ? item.suggested_line_ids
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id.length <= MAX_ID_CHARS)
          .slice(0, MAX_SUGGESTED_LINES)
      : [];

    const doc = docsById.get(documentId);
    const addendumSeq =
      typeof item.addendum_seq === 'number' &&
      Number.isInteger(item.addendum_seq) &&
      item.addendum_seq >= 0 &&
      item.addendum_seq <= 1000
        ? item.addendum_seq
        : doc?.addendumSeq ?? 1;

    const newQuoteExists = Boolean(doc && newQuote.length > 0 && doc.text.includes(newQuote));
    const oldQuoteValid = oldQuote.length === 0 || baselineText.includes(oldQuote);
    const quoteExists = newQuoteExists && oldQuoteValid;
    if (quoteExists) {
      accepted += 1;
    } else {
      quarantined += 1;
    }

    output.push({
      clauseId,
      documentId,
      addendumSeq,
      changeType,
      oldQuote,
      newQuote,
      summary,
      confidence: quoteExists ? confidence : Math.min(confidence, 0.3),
      suggestedLineIds,
      modelTier: tier,
      providerAdapter: adapter,
    });
  }

  return { findings: output, accepted, quarantined };
}

export async function executeOpenAiCompatibleExtraction(params: {
  adapter: NebiusProviderAdapter;
  providerLabel: string;
  keyEnvName: string;
  missingEndpointMessage: string;
  invalidEndpointMessage: string;
  defaultBaseUrl: string;
  defaultFastModel: string;
  defaultReasoningModel: string;
  validateEndpoint: (endpointUrl: string) => boolean;
  baseline: TenderDocumentInput;
  addenda: TenderDocumentInput[];
  boqLineIds: string[];
  config: OpenAiExtractionConfig;
}): Promise<OpenAiExtractionResult> {
  const {
    adapter,
    providerLabel,
    keyEnvName,
    missingEndpointMessage,
    invalidEndpointMessage,
    defaultBaseUrl,
    defaultFastModel,
    defaultReasoningModel,
    validateEndpoint,
    baseline,
    addenda,
    boqLineIds,
    config,
  } = params;

  const rawApiKey = config.apiKey ?? '';
  const apiKeyHasControl = hasControlChars(rawApiKey);
  const apiKey = rawApiKey.trim();
  const fastModel = (config.fastModel ?? '').trim() || defaultFastModel;
  const reasoningModel = (config.reasoningModel ?? '').trim() || defaultReasoningModel;
  const explicitModel =
    typeof config.selectedModel === 'string' && config.selectedModel.trim().length > 0
      ? config.selectedModel.trim()
      : null;

  const selectedTier = selectNebiusModelTier(addenda.length);
  const configuredModelInvalid = !isValidModelId(fastModel) || !isValidModelId(reasoningModel);
  const explicitModelInvalid = explicitModel !== null && !isValidModelId(explicitModel);
  const modelInvalid = explicitModelInvalid || configuredModelInvalid;
  const rawSelectedModel = explicitModel ?? (selectedTier === 'reasoning' ? reasoningModel : fastModel);
  const selectedModel = modelInvalid ? '[invalid model redacted]' : rawSelectedModel;

  const durableLedger = config.durableLedger ?? DurableBudgetLedger.createDefaultZero();
  const maxOutputTokens =
    durableLedger.config.nebiusMaxOutputTokens ?? DEFAULT_NEBIUS_MAX_OUTPUT_TOKENS;
  const nowFn = config.nowIso ?? (() => new Date().toISOString());

  const rawBaseUrl = (config.baseUrl ?? '').trim() || defaultBaseUrl;
  const endpointCheck = normalizeAndValidateChatEndpoint(rawBaseUrl, validateEndpoint);
  const endpoint = endpointCheck.endpoint;
  const endpointValid = endpointCheck.ok;
  const endpointLabel = endpointValid ? endpoint : (rawBaseUrl ? REDACTED_ENDPOINT_LABEL : '[unconfigured endpoint]');
  const trace: ProviderTraceEntry[] = [];
  const traceIdPrefix = adapter === 'ai_cloud' ? 'nebius-cloud' : 'nebius';

  const attempt1PreviewBody = buildNebiusChatRequestBody({
    baseline,
    addenda,
    boqLineIds,
    model: selectedModel,
    tier: selectedTier,
    maxOutputTokens,
    isRetry: false,
  });
  const attempt1Estimate = estimateNebiusPayloadTokens(attempt1PreviewBody);

  if (modelInvalid) {
    const message = explicitModelInvalid
      ? `Invalid model identifier supplied for ${providerLabel}. Deterministic results remain intact.`
      : `Invalid server-configured model identifier for ${providerLabel}. Deterministic results remain intact.`;
    trace.push({
      id: `${traceIdPrefix}-1`,
      provider: 'nebius',
      adapter,
      operation: 'chat.completions',
      endpoint: endpointLabel,
      method: 'POST',
      attemptNumber: 1,
      isRetry: false,
      model: '[invalid model redacted]',
      tier: selectedTier,
      standardCode: null,
      requestedAt: nowFn(),
      latencyMs: 0,
      outboundAttempted: false,
      outcome: 'blocked_invalid_budget',
      httpStatus: null,
      estimatedInputTokens: attempt1Estimate.estimatedInputTokens,
      worstCaseInputTokens: attempt1Estimate.worstCaseInputTokens,
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reservedNanoUsd: '0',
      committedNanoUsd: '0',
      budgetReasonCode: 'invalid_model_id',
      reportedUsage: null,
      requestBody: null,
      message,
    });
    return {
      status: 'error',
      providerAdapter: adapter,
      selectedModel: '[invalid model redacted]',
      fastModel: isValidModelId(fastModel) ? fastModel : '[invalid model redacted]',
      reasoningModel: isValidModelId(reasoningModel) ? reasoningModel : '[invalid model redacted]',
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message,
      trace,
    };
  }

  if (!apiKey) {
    const message = `${keyEnvName} is not set on the local server. Continuing with deterministic engine only.`;
    trace.push({
      id: `${traceIdPrefix}-1`,
      provider: 'nebius',
      adapter,
      operation: 'chat.completions',
      endpoint: endpointLabel,
      method: 'POST',
      attemptNumber: 1,
      isRetry: false,
      model: selectedModel,
      tier: selectedTier,
      standardCode: null,
      requestedAt: nowFn(),
      latencyMs: 0,
      outboundAttempted: false,
      outcome: 'skipped_missing_key',
      httpStatus: null,
      estimatedInputTokens: attempt1Estimate.estimatedInputTokens,
      worstCaseInputTokens: attempt1Estimate.worstCaseInputTokens,
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reservedNanoUsd: '0',
      committedNanoUsd: '0',
      budgetReasonCode: 'missing_api_key',
      reportedUsage: null,
      requestBody: attempt1PreviewBody,
      message,
    });
    return {
      status: 'skipped_missing_key',
      providerAdapter: adapter,
      selectedModel,
      fastModel,
      reasoningModel,
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message,
      trace,
    };
  }

  if (apiKeyHasControl) {
    const message = `${keyEnvName} contains invalid control characters. Blocked pre-flight without reserving budget.`;
    trace.push({
      id: `${traceIdPrefix}-1`,
      provider: 'nebius',
      adapter,
      operation: 'chat.completions',
      endpoint: endpointLabel,
      method: 'POST',
      attemptNumber: 1,
      isRetry: false,
      model: selectedModel,
      tier: selectedTier,
      standardCode: null,
      requestedAt: nowFn(),
      latencyMs: 0,
      outboundAttempted: false,
      outcome: 'blocked_invalid_budget',
      httpStatus: null,
      estimatedInputTokens: attempt1Estimate.estimatedInputTokens,
      worstCaseInputTokens: attempt1Estimate.worstCaseInputTokens,
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reservedNanoUsd: '0',
      committedNanoUsd: '0',
      budgetReasonCode: 'invalid_api_key',
      reportedUsage: null,
      requestBody: null,
      message,
    });
    return {
      status: 'error',
      providerAdapter: adapter,
      selectedModel,
      fastModel,
      reasoningModel,
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message,
      trace,
    };
  }

  if (!endpointValid) {
    const message = rawBaseUrl ? invalidEndpointMessage : missingEndpointMessage;
    trace.push({
      id: `${traceIdPrefix}-1`,
      provider: 'nebius',
      adapter,
      operation: 'chat.completions',
      endpoint: endpointLabel,
      method: 'POST',
      attemptNumber: 1,
      isRetry: false,
      model: selectedModel,
      tier: selectedTier,
      standardCode: null,
      requestedAt: nowFn(),
      latencyMs: 0,
      outboundAttempted: false,
      outcome: 'blocked_invalid_endpoint',
      httpStatus: null,
      estimatedInputTokens: attempt1Estimate.estimatedInputTokens,
      worstCaseInputTokens: attempt1Estimate.worstCaseInputTokens,
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reservedNanoUsd: '0',
      committedNanoUsd: '0',
      budgetReasonCode: rawBaseUrl ? 'invalid_endpoint' : 'unconfigured_endpoint',
      reportedUsage: null,
      requestBody: attempt1PreviewBody,
      message,
    });
    return {
      status: 'error',
      providerAdapter: adapter,
      selectedModel,
      fastModel,
      reasoningModel,
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message,
      trace,
    };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs =
    typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
      ? Math.min(config.timeoutMs, 60000)
      : 20000;

  const docsById = new Map<string, TenderDocumentInput>();
  docsById.set(baseline.id, baseline);
  addenda.forEach((doc) => docsById.set(doc.id, doc));

  let retriesUsed = 0;
  let lastError = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const isRetry = attempt === 1;
    const requestBody = buildNebiusChatRequestBody({
      baseline,
      addenda,
      boqLineIds,
      model: selectedModel,
      tier: selectedTier,
      maxOutputTokens,
      isRetry,
    });
    const estimate = estimateNebiusPayloadTokens(requestBody);

    const res = await durableLedger.reserveNebiusAttemptAsync({
      adapter,
      model: selectedModel,
      estimate,
    });
    if (!res.ok) {
      trace.push({
        id: `${traceIdPrefix}-${attempt + 1}`,
        provider: 'nebius',
        adapter,
        operation: 'chat.completions',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: attempt + 1,
        isRetry,
        model: selectedModel,
        tier: selectedTier,
        standardCode: null,
        requestedAt: nowFn(),
        latencyMs: 0,
        outboundAttempted: false,
        outcome: res.outcome,
        httpStatus: null,
        estimatedInputTokens: estimate.estimatedInputTokens,
        worstCaseInputTokens: estimate.worstCaseInputTokens,
        maxOutputTokens: estimate.maxOutputTokens,
        reservedTokens: 0,
        committedTokens: 0,
        reservedNanoUsd: '0',
        committedNanoUsd: '0',
        budgetReasonCode: res.budgetReasonCode,
        reportedUsage: null,
        requestBody,
        message: res.message,
      });
      if (attempt === 0) {
        return {
          status: 'blocked_budget',
          providerAdapter: adapter,
          selectedModel,
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed: 0,
          message: res.message,
          trace,
        };
      }
      lastError = `${lastError ? `${lastError} ` : ''}Retry skipped (${res.message})`;
      break;
    }
    const reservedTokens = res.reservedTokens;
    const reservedNanoUsd = res.reservedNanoUsd;
    const finalizeFn = async (args: {
      outboundAttempted: boolean;
      reportedUsage?: ProviderReportedUsage | null;
      outcomeLabel?: string;
    }) => {
      const fin = await res.finalizeAsync(args);
      return { committedTokens: fin.committedTokens, committedNanoUsd: fin.committedNanoUsd };
    };

    if (isRetry) {
      retriesUsed = 1;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const requestedAt = nowFn();
    const startedMs = performance.now();

    let outboundAttempted = false;
    let httpStatus: number | null = null;
    let reportedUsage: ProviderReportedUsage | null = null;
    let outcome: ProviderAttemptOutcome = 'network_error';
    let attemptMessage = '';
    let finalized = false;
    let committedTokens = 0;
    let committedNanoUsd = 0n;

    const finalizeReservation = async () => {
      if (!finalized) {
        finalized = true;
        const fin = await finalizeFn({
          outboundAttempted,
          reportedUsage,
          outcomeLabel: outcome,
        });
        committedTokens = fin.committedTokens;
        committedNanoUsd = fin.committedNanoUsd;
      }
    };

    try {
      outboundAttempted = true;
      const response = await fetchFn(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      httpStatus = response.status;

      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        outcome = 'redirect_blocked';
        attemptMessage = `${providerLabel} endpoint attempted a redirect (HTTP ${response.status}), which is prohibited. Deterministic results remain intact.`;
        await finalizeReservation();
        trace.push({
          id: `${traceIdPrefix}-${attempt + 1}`,
          provider: 'nebius',
          adapter,
          operation: 'chat.completions',
          endpoint: endpointLabel,
          method: 'POST',
          attemptNumber: attempt + 1,
          isRetry,
          model: selectedModel,
          tier: selectedTier,
          standardCode: null,
          requestedAt,
          latencyMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100),
          outboundAttempted,
          outcome,
          httpStatus,
          estimatedInputTokens: estimate.estimatedInputTokens,
          worstCaseInputTokens: estimate.worstCaseInputTokens,
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens,
          committedTokens,
          reservedNanoUsd: durableLedger ? reservedNanoUsd.toString() : null,
          committedNanoUsd: durableLedger ? committedNanoUsd.toString() : null,
          reportedUsage,
          requestBody,
          message: attemptMessage,
        });
        return {
          status: 'error',
          providerAdapter: adapter,
          selectedModel,
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed,
          message: attemptMessage,
          trace,
        };
      }

      if (!response.ok) {
        outcome = 'http_error';
        attemptMessage = `${providerLabel} endpoint returned HTTP ${response.status}. Deterministic results remain intact.`;
        await finalizeReservation();
        trace.push({
          id: `${traceIdPrefix}-${attempt + 1}`,
          provider: 'nebius',
          adapter,
          operation: 'chat.completions',
          endpoint: endpointLabel,
          method: 'POST',
          attemptNumber: attempt + 1,
          isRetry,
          model: selectedModel,
          tier: selectedTier,
          standardCode: null,
          requestedAt,
          latencyMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100),
          outboundAttempted,
          outcome,
          httpStatus,
          estimatedInputTokens: estimate.estimatedInputTokens,
          worstCaseInputTokens: estimate.worstCaseInputTokens,
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens,
          committedTokens,
          reservedNanoUsd: durableLedger ? reservedNanoUsd.toString() : null,
          committedNanoUsd: durableLedger ? committedNanoUsd.toString() : null,
          reportedUsage,
          requestBody,
          message: attemptMessage,
        });
        return {
          status: 'error',
          providerAdapter: adapter,
          selectedModel,
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed,
          message: attemptMessage,
          trace,
        };
      }

      let rawBodyText = '';
      try {
        rawBodyText = await response.text();
      } catch (readErr) {
        const readMsg = readErr instanceof Error ? readErr.message : 'Failed to read response body';
        const redacted = readMsg.replaceAll(apiKey, '[REDACTED]');
        outcome = 'network_error';
        attemptMessage = redacted;
        lastError = redacted;
        if (attempt === 1) {
          break;
        }
        continue;
      }

      let payload: {
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: unknown;
      } | null = null;
      try {
        const parsedOuter: unknown = JSON.parse(rawBodyText);
        if (parsedOuter && typeof parsedOuter === 'object' && !Array.isArray(parsedOuter)) {
          payload = parsedOuter as {
            choices?: Array<{ message?: { content?: unknown } }>;
            usage?: unknown;
          };
        }
      } catch {
        payload = null;
      }

      if (!payload) {
        outcome = 'invalid_response';
        attemptMessage = `${providerLabel} returned HTTP 200 with malformed non-JSON response body.`;
        lastError = attemptMessage;
        continue;
      }

      reportedUsage = extractNebiusUsage(payload.usage);
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        outcome = 'invalid_response';
        attemptMessage = `${providerLabel} response omitted string message content.`;
        lastError = attemptMessage;
        continue;
      }

      const parsed = parseJsonStrict(content);
      if (!parsed) {
        outcome = 'invalid_response';
        attemptMessage = `${providerLabel} response failed strict JSON schema validation.`;
        lastError = attemptMessage;
        continue;
      }

      const normalized = validateAndNormalizeCandidates(
        parsed.findings,
        baseline.text,
        docsById,
        selectedTier,
        adapter,
      );
      outcome = normalized.quarantined > 0 ? 'partial_review' : 'ok';
      attemptMessage =
        normalized.quarantined > 0
          ? `Validated ${normalized.accepted} span(s) via ${selectedModel} (${providerLabel}); quarantined ${normalized.quarantined} finding(s) for review.`
          : `Validated ${normalized.accepted} finding(s) via ${selectedModel} (${providerLabel}, ${selectedTier} tier).`;
      await finalizeReservation();
      trace.push({
        id: `${traceIdPrefix}-${attempt + 1}`,
        provider: 'nebius',
        adapter,
        operation: 'chat.completions',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: attempt + 1,
        isRetry,
        model: selectedModel,
        tier: selectedTier,
        standardCode: null,
        requestedAt,
        latencyMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100),
        outboundAttempted,
        outcome,
        httpStatus,
        estimatedInputTokens: estimate.estimatedInputTokens,
        worstCaseInputTokens: estimate.worstCaseInputTokens,
        maxOutputTokens: estimate.maxOutputTokens,
        reservedTokens,
        committedTokens,
        reservedNanoUsd: durableLedger ? reservedNanoUsd.toString() : null,
        committedNanoUsd: durableLedger ? committedNanoUsd.toString() : null,
        reportedUsage,
        requestBody,
        message: attemptMessage,
      });

      return {
        status: normalized.quarantined > 0 ? 'partial_review' : 'ok',
        providerAdapter: adapter,
        selectedModel,
        fastModel,
        reasoningModel,
        findings: normalized.findings,
        findingsAccepted: normalized.accepted,
        findingsQuarantined: normalized.quarantined,
        retriesUsed,
        message: attemptMessage,
        trace,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Request failed';
      const redacted = msg.replaceAll(apiKey, '[REDACTED]');
      outcome = /redirect/i.test(redacted) ? 'redirect_blocked' : 'network_error';
      attemptMessage = redacted;
      lastError = redacted;
      if (/redirect/i.test(lastError) || attempt === 1) {
        break;
      }
    } finally {
      clearTimeout(timer);
      await finalizeReservation();
      const recorded = trace.some((entry) => entry.id === `${traceIdPrefix}-${attempt + 1}`);
      if (!recorded) {
        trace.push({
          id: `${traceIdPrefix}-${attempt + 1}`,
          provider: 'nebius',
          adapter,
          operation: 'chat.completions',
          endpoint: endpointLabel,
          method: 'POST',
          attemptNumber: attempt + 1,
          isRetry,
          model: selectedModel,
          tier: selectedTier,
          standardCode: null,
          requestedAt,
          latencyMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100),
          outboundAttempted,
          outcome,
          httpStatus,
          estimatedInputTokens: estimate.estimatedInputTokens,
          worstCaseInputTokens: estimate.worstCaseInputTokens,
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens: outboundAttempted ? reservedTokens : 0,
          committedTokens,
          reservedNanoUsd: durableLedger ? (outboundAttempted ? reservedNanoUsd.toString() : '0') : null,
          committedNanoUsd: durableLedger ? committedNanoUsd.toString() : null,
          reportedUsage,
          requestBody,
          message: attemptMessage || lastError || `${providerLabel} attempt failed.`,
        });
      }
    }
  }

  return {
    status: 'error',
    providerAdapter: adapter,
    selectedModel,
    fastModel,
    reasoningModel,
    findings: [],
    findingsAccepted: 0,
    findingsQuarantined: 0,
    retriesUsed,
    message: `${lastError || `${providerLabel} extraction failed.`} Deterministic results remain intact.`,
    trace,
  };
}
