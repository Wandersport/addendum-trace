import {
  buildNebiusChatRequestBody,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  estimateNebiusPayloadTokens,
  extractNebiusUsage,
  isAllowedProviderEndpoint,
  normalizeNebiusEndpoint,
  safeEndpointLabel,
  selectNebiusModelTier,
  ServerBudgetLedger,
  type ProviderAttemptOutcome,
  type ProviderReportedUsage,
  type ProviderTraceEntry,
} from '../src/engine/providerTrace.ts';
import type { ChangeType, ExternalAiFindingInput, TenderDocumentInput } from '../src/engine/types.ts';

export {
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
};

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

export interface NebiusConfig {
  apiKey?: string;
  baseUrl?: string;
  fastModel?: string;
  reasoningModel?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  ledger?: ServerBudgetLedger;
  nowIso?: () => string;
}

export interface NebiusAnalysisResult {
  status: 'skipped_missing_key' | 'blocked_budget' | 'ok' | 'partial_review' | 'error';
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
    });
  }

  return { findings: output, accepted, quarantined };
}

export async function analyzeWithNebiusTokenFactory(
  baseline: TenderDocumentInput,
  addenda: TenderDocumentInput[],
  boqLineIds: string[],
  config: NebiusConfig = {},
): Promise<NebiusAnalysisResult> {
  const apiKey = (config.apiKey ?? '').trim();
  const fastModel = (config.fastModel ?? '').trim() || DEFAULT_NEBIUS_FAST_MODEL;
  const reasoningModel = (config.reasoningModel ?? '').trim() || DEFAULT_NEBIUS_REASONING_MODEL;
  const ledger = config.ledger ?? ServerBudgetLedger.createDefaultZero();
  const nowFn = config.nowIso ?? (() => new Date().toISOString());

  const selectedTier = selectNebiusModelTier(addenda.length);
  const selectedModel = selectedTier === 'reasoning' ? reasoningModel : fastModel;
  const baseUrl = (config.baseUrl ?? '').trim() || DEFAULT_NEBIUS_BASE_URL;
  const endpoint = normalizeNebiusEndpoint(baseUrl);
  const endpointLabel = safeEndpointLabel(endpoint);
  const trace: ProviderTraceEntry[] = [];

  const attempt1PreviewBody = buildNebiusChatRequestBody({
    baseline,
    addenda,
    boqLineIds,
    model: selectedModel,
    tier: selectedTier,
    maxOutputTokens: ledger.config.nebiusMaxOutputTokens,
    isRetry: false,
  });
  const attempt1Estimate = estimateNebiusPayloadTokens(attempt1PreviewBody);

  if (!apiKey) {
    const message = 'NEBIUS_API_KEY is not set on the local server. Continuing with deterministic engine only.';
    trace.push({
      id: 'nebius-1',
      provider: 'nebius',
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
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reportedUsage: null,
      requestBody: attempt1PreviewBody,
      message,
    });
    return {
      status: 'skipped_missing_key',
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

  if (!isAllowedProviderEndpoint(endpoint)) {
    const message = 'Token Factory base URL must use HTTPS (or HTTP on loopback for local testing). Deterministic results remain intact.';
    trace.push({
      id: 'nebius-1',
      provider: 'nebius',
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
      maxOutputTokens: attempt1Estimate.maxOutputTokens,
      reservedTokens: 0,
      committedTokens: 0,
      reportedUsage: null,
      requestBody: attempt1PreviewBody,
      message,
    });
    return {
      status: 'error',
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
      maxOutputTokens: ledger.config.nebiusMaxOutputTokens,
      isRetry,
    });
    const estimate = estimateNebiusPayloadTokens(requestBody);

    const reservation = ledger.reserveNebiusAttempt(estimate.totalReservedTokens);
    if (!reservation.ok) {
      trace.push({
        id: `nebius-${attempt + 1}`,
        provider: 'nebius',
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
        outcome: reservation.outcome,
        httpStatus: null,
        estimatedInputTokens: estimate.estimatedInputTokens,
        maxOutputTokens: estimate.maxOutputTokens,
        reservedTokens: 0,
        committedTokens: 0,
        reportedUsage: null,
        requestBody,
        message: reservation.message,
      });

      if (attempt === 0) {
        return {
          status: 'blocked_budget',
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed: 0,
          message: reservation.message,
          trace,
        };
      }
      lastError = `${lastError ? `${lastError} ` : ''}Retry skipped (${reservation.message})`;
      break;
    }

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

    const finalizeReservation = () => {
      if (!finalized) {
        finalized = true;
        const fin = reservation.finalize({
          outboundAttempted,
          reportedTotalTokens: reportedUsage?.totalTokens ?? null,
        });
        committedTokens = fin.committedTokens;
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
        attemptMessage = `Token Factory endpoint attempted a redirect (HTTP ${response.status}), which is prohibited. Deterministic results remain intact.`;
        finalizeReservation();
        trace.push({
          id: `nebius-${attempt + 1}`,
          provider: 'nebius',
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
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens: reservation.reservedTokens,
          committedTokens,
          reportedUsage,
          requestBody,
          message: attemptMessage,
        });
        return {
          status: 'error',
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
        attemptMessage = `Token Factory endpoint returned HTTP ${response.status}. Deterministic results remain intact.`;
        finalizeReservation();
        trace.push({
          id: `nebius-${attempt + 1}`,
          provider: 'nebius',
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
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens: reservation.reservedTokens,
          committedTokens,
          reportedUsage,
          requestBody,
          message: attemptMessage,
        });
        return {
          status: 'error',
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
        attemptMessage = 'Token Factory returned HTTP 200 with malformed non-JSON response body.';
        lastError = attemptMessage;
        continue;
      }

      reportedUsage = extractNebiusUsage(payload.usage);
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        outcome = 'invalid_response';
        attemptMessage = 'Token Factory response omitted string message content.';
        lastError = attemptMessage;
        continue;
      }

      const parsed = parseJsonStrict(content);
      if (!parsed) {
        outcome = 'invalid_response';
        attemptMessage = 'Token Factory response failed strict JSON schema validation.';
        lastError = attemptMessage;
        continue;
      }

      const normalized = validateAndNormalizeCandidates(
        parsed.findings,
        baseline.text,
        docsById,
        selectedTier,
      );
      outcome = normalized.quarantined > 0 ? 'partial_review' : 'ok';
      attemptMessage =
        normalized.quarantined > 0
          ? `Validated ${normalized.accepted} span(s) via ${selectedModel}; quarantined ${normalized.quarantined} finding(s) for review.`
          : `Validated ${normalized.accepted} finding(s) via ${selectedModel} (${selectedTier} tier).`;
      finalizeReservation();
      trace.push({
        id: `nebius-${attempt + 1}`,
        provider: 'nebius',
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
        maxOutputTokens: estimate.maxOutputTokens,
        reservedTokens: reservation.reservedTokens,
        committedTokens,
        reportedUsage,
        requestBody,
        message: attemptMessage,
      });

      return {
        status: normalized.quarantined > 0 ? 'partial_review' : 'ok',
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
      // Never echo credentials if an upstream error includes request headers.
      const redacted = msg.replaceAll(apiKey, '[REDACTED]');
      outcome = /redirect/i.test(redacted) ? 'redirect_blocked' : 'network_error';
      attemptMessage = redacted;
      lastError = redacted;
      if (/redirect/i.test(lastError) || attempt === 1) {
        break;
      }
    } finally {
      clearTimeout(timer);
      finalizeReservation();
      const recorded = trace.some((entry) => entry.id === `nebius-${attempt + 1}`);
      if (!recorded) {
        trace.push({
          id: `nebius-${attempt + 1}`,
          provider: 'nebius',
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
          maxOutputTokens: estimate.maxOutputTokens,
          reservedTokens: outboundAttempted ? reservation.reservedTokens : 0,
          committedTokens,
          reportedUsage,
          requestBody,
          message: attemptMessage || lastError || 'Nebius Token Factory attempt failed.',
        });
      }
    }
  }

  return {
    status: 'error',
    fastModel,
    reasoningModel,
    findings: [],
    findingsAccepted: 0,
    findingsQuarantined: 0,
    retriesUsed,
    message: `${lastError || 'Nebius Token Factory extraction failed.'} Deterministic results remain intact.`,
    trace,
  };
}
