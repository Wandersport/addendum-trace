import { sanitizeExternalUrl } from '../src/engine/export.ts';
import {
  buildTavilySearchRequestBody,
  DEFAULT_TAVILY_URL,
  isAllowedProviderEndpoint,
  MAX_STANDARDS_PER_REQUEST,
  safeEndpointLabel,
  ServerBudgetLedger,
  type ProviderAttemptOutcome,
  type ProviderTraceEntry,
} from '../src/engine/providerTrace.ts';
import { sha256Hex } from '../src/engine/sha256.ts';
import type { ExternalStandardEvidence } from '../src/engine/types.ts';

export { DEFAULT_TAVILY_URL };

export interface TavilyConfig {
  apiKey?: string;
  endpointUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  ledger?: ServerBudgetLedger;
  nowIso?: () => string;
}

export interface TavilyLookupResult {
  status: 'skipped_missing_key' | 'blocked_budget' | 'ok' | 'partial_unverified' | 'error';
  evidence: ExternalStandardEvidence[];
  standardsChecked: number;
  standardsRetrieved: number;
  standardsVerified: number;
  message: string;
  trace: ProviderTraceEntry[];
}

function unverifiedEvidence(
  std: { code: string; clauseIds: string[] },
  snippet: string,
  errorMessage?: string,
): ExternalStandardEvidence {
  return {
    code: std.code,
    status: 'external_unverified',
    title: `Public standard reference ${std.code}`,
    url: null,
    fetchedAt: null,
    snippet,
    snippetSha256: null,
    clauseIds: std.clauseIds,
    provider: 'none',
    ...(errorMessage ? { errorMessage } : {}),
  };
}

export async function groundStandardsWithTavily(
  standards: Array<{ code: string; clauseIds: string[] }>,
  config: TavilyConfig = {},
): Promise<TavilyLookupResult> {
  const apiKey = (config.apiKey ?? '').trim();
  const ledger = config.ledger ?? ServerBudgetLedger.createDefaultZero();
  const nowFn = config.nowIso ?? (() => new Date().toISOString());
  const endpoint = (config.endpointUrl ?? '').trim() || DEFAULT_TAVILY_URL;
  const endpointLabel = safeEndpointLabel(endpoint);
  const trace: ProviderTraceEntry[] = [];

  if (standards.length === 0) {
    return {
      status: 'ok',
      evidence: [],
      standardsChecked: 0,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: 'No external standard references required lookup.',
      trace,
    };
  }

  const boundedStandards = standards.slice(0, MAX_STANDARDS_PER_REQUEST);

  if (!apiKey) {
    const message = 'TAVILY_API_KEY is not set on the local server. Standards remain marked external_unverified.';
    boundedStandards.forEach((std, idx) => {
      trace.push({
        id: `tavily-${idx + 1}`,
        provider: 'tavily',
        operation: 'search',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: idx + 1,
        isRetry: false,
        model: null,
        tier: null,
        standardCode: std.code,
        requestedAt: nowFn(),
        latencyMs: 0,
        outboundAttempted: false,
        outcome: 'skipped_missing_key',
        httpStatus: null,
        estimatedInputTokens: null,
        maxOutputTokens: null,
        reservedTokens: null,
        committedTokens: null,
        reportedUsage: null,
        requestBody: buildTavilySearchRequestBody(std.code),
        message,
      });
    });
    return {
      status: 'skipped_missing_key',
      evidence: standards.map((std) =>
        unverifiedEvidence(
          std,
          'TAVILY_API_KEY is not set on the local server. Standard remains external_unverified.',
        ),
      ),
      standardsChecked: boundedStandards.length,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message,
      trace,
    };
  }

  if (!isAllowedProviderEndpoint(endpoint)) {
    const message = 'Tavily endpoint URL must use HTTPS (or HTTP on loopback for local testing).';
    boundedStandards.forEach((std, idx) => {
      trace.push({
        id: `tavily-${idx + 1}`,
        provider: 'tavily',
        operation: 'search',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: idx + 1,
        isRetry: false,
        model: null,
        tier: null,
        standardCode: std.code,
        requestedAt: nowFn(),
        latencyMs: 0,
        outboundAttempted: false,
        outcome: 'blocked_invalid_endpoint',
        httpStatus: null,
        estimatedInputTokens: null,
        maxOutputTokens: null,
        reservedTokens: null,
        committedTokens: null,
        reportedUsage: null,
        requestBody: buildTavilySearchRequestBody(std.code),
        message,
      });
    });
    return {
      status: 'error',
      evidence: standards.map((std) =>
        unverifiedEvidence(
          std,
          'Invalid Tavily endpoint URL configuration. Lookup skipped without blocking recosting.',
          'Invalid endpoint URL',
        ),
      ),
      standardsChecked: boundedStandards.length,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message,
      trace,
    };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs =
    typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
      ? Math.min(config.timeoutMs, 30000)
      : 15000;

  const evidence: ExternalStandardEvidence[] = [];
  let retrievedCount = 0;
  let blockedCount = 0;

  for (let i = 0; i < boundedStandards.length; i += 1) {
    const std = boundedStandards[i]!;
    const requestBody = buildTavilySearchRequestBody(std.code);
    const reservation = ledger.reserveTavilyRequest();

    if (!reservation.ok) {
      blockedCount += 1;
      evidence.push(unverifiedEvidence(std, reservation.message, reservation.outcome));
      trace.push({
        id: `tavily-${i + 1}`,
        provider: 'tavily',
        operation: 'search',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: i + 1,
        isRetry: false,
        model: null,
        tier: null,
        standardCode: std.code,
        requestedAt: nowFn(),
        latencyMs: 0,
        outboundAttempted: false,
        outcome: reservation.outcome,
        httpStatus: null,
        estimatedInputTokens: null,
        maxOutputTokens: null,
        reservedTokens: null,
        committedTokens: null,
        reportedUsage: null,
        requestBody,
        message: reservation.message,
      });
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const requestedAt = nowFn();
    const startedMs = performance.now();

    let outboundAttempted = false;
    let httpStatus: number | null = null;
    let outcome: ProviderAttemptOutcome = 'network_error';
    let attemptMessage = '';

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
        attemptMessage = `Tavily endpoint attempted a redirect (HTTP ${response.status}), which is prohibited. Recosting proceeded without blocking.`;
        evidence.push(
          unverifiedEvidence(std, attemptMessage, `Redirect prohibited (HTTP ${response.status})`),
        );
        continue;
      }

      if (!response.ok) {
        outcome = 'http_error';
        attemptMessage = `Tavily lookup returned HTTP ${response.status}. Recosting proceeded without blocking.`;
        evidence.push(unverifiedEvidence(std, attemptMessage, `HTTP ${response.status}`));
        continue;
      }

      const rawBodyText = await response.text();
      let data: {
        results?: Array<{ title?: unknown; url?: unknown; content?: unknown }>;
      } | null = null;
      try {
        const parsedOuter: unknown = JSON.parse(rawBodyText);
        if (parsedOuter && typeof parsedOuter === 'object' && !Array.isArray(parsedOuter)) {
          data = parsedOuter as {
            results?: Array<{ title?: unknown; url?: unknown; content?: unknown }>;
          };
        }
      } catch {
        data = null;
      }

      if (!data) {
        outcome = 'invalid_response';
        attemptMessage = 'Tavily returned HTTP 200 with malformed non-JSON response body.';
        evidence.push(unverifiedEvidence(std, attemptMessage));
        continue;
      }
      const results = Array.isArray(data.results) ? data.results : [];
      const top = results[0];
      const safeUrl = typeof top?.url === 'string' ? sanitizeExternalUrl(top.url) : null;
      const snippet = typeof top?.content === 'string' ? top.content.trim().slice(0, 600) : '';
      const title =
        typeof top?.title === 'string' && top.title.trim() ? top.title.trim().slice(0, 200) : std.code;

      if (!safeUrl || !snippet) {
        outcome = 'invalid_response';
        attemptMessage = 'No valid HTTPS/HTTP search snippet returned by Tavily.';
        evidence.push(unverifiedEvidence(std, attemptMessage));
        continue;
      }

      // Search snippets are retrieved evidence only, never authoritative verification of official standard text.
      retrievedCount += 1;
      outcome = 'retrieved_unverified';
      attemptMessage = `Retrieved snippet for ${std.code} (marked retrieved_unverified; official standard text was not verified).`;
      evidence.push({
        code: std.code,
        status: 'retrieved_unverified',
        title,
        url: safeUrl,
        fetchedAt: nowFn(),
        snippet,
        snippetSha256: sha256Hex(snippet),
        clauseIds: std.clauseIds,
        provider: 'tavily',
      });
    } catch (err) {
      const msg = (err instanceof Error ? err.message : 'Network error').replaceAll(apiKey, '[REDACTED]');
      outcome = /redirect/i.test(msg) ? 'redirect_blocked' : 'network_error';
      attemptMessage = `Tavily lookup unavailable (${msg}). Recosting continued deterministically.`;
      evidence.push(unverifiedEvidence(std, attemptMessage, msg));
    } finally {
      clearTimeout(timer);
      reservation.finalize({ outboundAttempted });
      trace.push({
        id: `tavily-${i + 1}`,
        provider: 'tavily',
        operation: 'search',
        endpoint: endpointLabel,
        method: 'POST',
        attemptNumber: i + 1,
        isRetry: false,
        model: null,
        tier: null,
        standardCode: std.code,
        requestedAt,
        latencyMs: Math.max(0, Math.round((performance.now() - startedMs) * 100) / 100),
        outboundAttempted,
        outcome,
        httpStatus,
        estimatedInputTokens: null,
        maxOutputTokens: null,
        reservedTokens: null,
        committedTokens: null,
        reportedUsage: null,
        requestBody,
        message: attemptMessage,
      });
    }
  }

  for (let i = MAX_STANDARDS_PER_REQUEST; i < standards.length; i += 1) {
    const std = standards[i]!;
    const msg = `Skipped because request exceeded ${MAX_STANDARDS_PER_REQUEST} standard lookups.`;
    evidence.push(unverifiedEvidence(std, msg));
    trace.push({
      id: `tavily-${i + 1}`,
      provider: 'tavily',
      operation: 'search',
      endpoint: endpointLabel,
      method: 'POST',
      attemptNumber: i + 1,
      isRetry: false,
      model: null,
      tier: null,
      standardCode: std.code,
      requestedAt: nowFn(),
      latencyMs: 0,
      outboundAttempted: false,
      outcome: 'blocked_per_request_cap',
      httpStatus: null,
      estimatedInputTokens: null,
      maxOutputTokens: null,
      reservedTokens: null,
      committedTokens: null,
      reportedUsage: null,
      requestBody: buildTavilySearchRequestBody(std.code),
      message: msg,
    });
  }

  if (retrievedCount > 0) {
    return {
      status: 'partial_unverified',
      evidence,
      standardsChecked: boundedStandards.length,
      standardsRetrieved: retrievedCount,
      standardsVerified: 0,
      message: `Checked ${boundedStandards.length} standard reference(s) via Tavily; retrieved ${retrievedCount} search snippet(s)${blockedCount > 0 ? `, blocked ${blockedCount} by budget cap` : ''} (marked retrieved_unverified; official standard text was not verified).`,
      trace,
    };
  }

  if (blockedCount > 0 && blockedCount === boundedStandards.length) {
    return {
      status: 'blocked_budget',
      evidence,
      standardsChecked: boundedStandards.length,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: `Blocked ${blockedCount} Tavily standard lookup(s) before outbound traffic due to server budget cap. Standards remain external_unverified.`,
      trace,
    };
  }

  return {
    status: 'error',
    evidence,
    standardsChecked: boundedStandards.length,
    standardsRetrieved: 0,
    standardsVerified: 0,
    message: `Checked ${boundedStandards.length} standard reference(s) via Tavily; no usable snippets retrieved${blockedCount > 0 ? ` (${blockedCount} blocked by budget cap)` : ''}.`,
    trace,
  };
}
