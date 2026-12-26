import { sanitizeExternalUrl } from '../src/engine/export.ts';
import { sha256Hex } from '../src/engine/sha256.ts';
import type { ExternalStandardEvidence } from '../src/engine/types.ts';

export const DEFAULT_TAVILY_URL = 'https://api.tavily.com/search';
const MAX_STANDARDS_PER_REQUEST = 25;

export interface TavilyConfig {
  apiKey?: string;
  endpointUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  nowIso?: () => string;
}

export interface TavilyLookupResult {
  status: 'skipped_missing_key' | 'ok' | 'partial_unverified' | 'error';
  evidence: ExternalStandardEvidence[];
  standardsChecked: number;
  standardsRetrieved: number;
  standardsVerified: number;
  message: string;
}

function isAllowedProviderEndpoint(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.username !== '' || parsed.password !== '') {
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
  if (standards.length === 0) {
    return {
      status: 'ok',
      evidence: [],
      standardsChecked: 0,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: 'No external standard references required lookup.',
    };
  }

  if (!apiKey) {
    return {
      status: 'skipped_missing_key',
      evidence: standards.map((std) =>
        unverifiedEvidence(
          std,
          'TAVILY_API_KEY is not set on the local server. Standard remains external_unverified.',
        ),
      ),
      standardsChecked: standards.length,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: 'TAVILY_API_KEY is not set on the local server. Standards remain marked external_unverified.',
    };
  }

  const endpoint = (config.endpointUrl ?? DEFAULT_TAVILY_URL).trim();
  if (!isAllowedProviderEndpoint(endpoint)) {
    return {
      status: 'error',
      evidence: standards.map((std) =>
        unverifiedEvidence(
          std,
          'Invalid Tavily endpoint URL configuration. Lookup skipped without blocking recosting.',
          'Invalid endpoint URL',
        ),
      ),
      standardsChecked: standards.length,
      standardsRetrieved: 0,
      standardsVerified: 0,
      message: 'Tavily endpoint URL must use HTTPS (or HTTP on loopback for local testing).',
    };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs =
    typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
      ? Math.min(config.timeoutMs, 30000)
      : 15000;
  const nowFn = config.nowIso ?? (() => new Date().toISOString());

  const evidence: ExternalStandardEvidence[] = [];
  let retrievedCount = 0;
  const boundedStandards = standards.slice(0, MAX_STANDARDS_PER_REQUEST);

  for (const std of boundedStandards) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: `"${std.code}" official standard specification amendment`,
          search_depth: 'basic',
          max_results: 2,
          include_answer: false,
        }),
        signal: controller.signal,
      });

      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        evidence.push(
          unverifiedEvidence(
            std,
            `Tavily endpoint attempted a redirect (HTTP ${response.status}), which is prohibited. Recosting proceeded without blocking.`,
            `Redirect prohibited (HTTP ${response.status})`,
          ),
        );
        continue;
      }

      if (!response.ok) {
        evidence.push(
          unverifiedEvidence(
            std,
            `Tavily lookup returned HTTP ${response.status}. Recosting proceeded without blocking.`,
            `HTTP ${response.status}`,
          ),
        );
        continue;
      }

      const data = (await response.json()) as {
        results?: Array<{ title?: unknown; url?: unknown; content?: unknown }>;
      };
      const results = Array.isArray(data?.results) ? data.results : [];
      const top = results[0];
      const safeUrl = typeof top?.url === 'string' ? sanitizeExternalUrl(top.url) : null;
      const snippet = typeof top?.content === 'string' ? top.content.trim().slice(0, 600) : '';
      const title = typeof top?.title === 'string' && top.title.trim() ? top.title.trim().slice(0, 200) : std.code;

      if (!safeUrl || !snippet) {
        evidence.push(
          unverifiedEvidence(std, 'No valid HTTPS/HTTP search snippet returned by Tavily.'),
        );
        continue;
      }

      // Search snippets are retrieved evidence only, never authoritative verification of official standard text.
      retrievedCount += 1;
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
      evidence.push(
        unverifiedEvidence(
          std,
          `Tavily lookup unavailable (${msg}). Recosting continued deterministically.`,
          msg,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  for (const std of standards.slice(MAX_STANDARDS_PER_REQUEST)) {
    evidence.push(
      unverifiedEvidence(
        std,
        `Skipped because request exceeded ${MAX_STANDARDS_PER_REQUEST} standard lookups.`,
      ),
    );
  }

  return {
    status: retrievedCount > 0 ? 'partial_unverified' : 'error',
    evidence,
    standardsChecked: boundedStandards.length,
    standardsRetrieved: retrievedCount,
    standardsVerified: 0,
    message:
      retrievedCount > 0
        ? `Checked ${boundedStandards.length} standard reference(s) via Tavily; retrieved ${retrievedCount} search snippet(s) (marked retrieved_unverified; official standard text was not verified).`
        : `Checked ${boundedStandards.length} standard reference(s) via Tavily; no usable snippets retrieved.`,
  };
}
