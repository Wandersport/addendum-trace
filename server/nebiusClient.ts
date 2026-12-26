import type { ChangeType, ExternalAiFindingInput, TenderDocumentInput } from '../src/engine/types.ts';

export const DEFAULT_NEBIUS_BASE_URL = 'https://api.tokenfactory.nebius.com/v1';
export const DEFAULT_NEBIUS_FAST_MODEL = 'meta-llama/Llama-3.3-70B-Instruct';
export const DEFAULT_NEBIUS_REASONING_MODEL = 'deepseek-ai/DeepSeek-R1';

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
}

export interface NebiusAnalysisResult {
  status: 'skipped_missing_key' | 'ok' | 'partial_review' | 'error';
  fastModel: string | null;
  reasoningModel: string | null;
  findings: ExternalAiFindingInput[];
  findingsAccepted: number;
  findingsQuarantined: number;
  retriesUsed: number;
  message: string;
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

function buildSystemPrompt(tier: 'fast' | 'reasoning'): string {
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

function normalizeEndpoint(baseUrl: string): string {
  const cleaned = baseUrl.trim().replace(/\/+$/, '');
  return cleaned.endsWith('/chat/completions') ? cleaned : `${cleaned}/chat/completions`;
}

export async function analyzeWithNebiusTokenFactory(
  baseline: TenderDocumentInput,
  addenda: TenderDocumentInput[],
  boqLineIds: string[],
  config: NebiusConfig = {},
): Promise<NebiusAnalysisResult> {
  const apiKey = (config.apiKey ?? '').trim();
  const fastModel = (config.fastModel ?? DEFAULT_NEBIUS_FAST_MODEL).trim();
  const reasoningModel = (config.reasoningModel ?? DEFAULT_NEBIUS_REASONING_MODEL).trim();

  if (!apiKey) {
    return {
      status: 'skipped_missing_key',
      fastModel,
      reasoningModel,
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message: 'NEBIUS_API_KEY is not set on the local server. Continuing with deterministic engine only.',
    };
  }

  const endpoint = normalizeEndpoint(config.baseUrl ?? DEFAULT_NEBIUS_BASE_URL);
  if (!isAllowedProviderEndpoint(endpoint)) {
    return {
      status: 'error',
      fastModel,
      reasoningModel,
      findings: [],
      findingsAccepted: 0,
      findingsQuarantined: 0,
      retriesUsed: 0,
      message: 'Token Factory base URL must use HTTPS (or HTTP on loopback for local testing). Deterministic results remain intact.',
    };
  }

  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs =
    typeof config.timeoutMs === 'number' && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
      ? Math.min(config.timeoutMs, 60000)
      : 20000;
  const useReasoningTier = addenda.length >= 2;
  const selectedTier: 'fast' | 'reasoning' = useReasoningTier ? 'reasoning' : 'fast';
  const selectedModel = useReasoningTier ? reasoningModel : fastModel;

  const docsById = new Map<string, TenderDocumentInput>();
  docsById.set(baseline.id, baseline);
  addenda.forEach((doc) => docsById.set(doc.id, doc));

  const userContent = JSON.stringify({
    baseline: { id: baseline.id, reference: baseline.reference, text: baseline.text },
    addenda: addenda.map((doc) => ({
      id: doc.id,
      addendumSeq: doc.addendumSeq,
      reference: doc.reference,
      text: doc.text,
    })),
    boqLineIds,
  });

  let retriesUsed = 0;
  let lastError = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt === 1) {
      retriesUsed = 1;
    }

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
          model: selectedModel,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: buildSystemPrompt(selectedTier) },
            {
              role: 'user',
              content:
                attempt === 0
                  ? userContent
                  : `${userContent}\n\nRetry notice: previous reply was not valid strict JSON matching the findings array schema.`,
            },
          ],
        }),
        signal: controller.signal,
      });

      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        return {
          status: 'error',
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed,
          message: `Token Factory endpoint attempted a redirect (HTTP ${response.status}), which is prohibited. Deterministic results remain intact.`,
        };
      }

      if (!response.ok) {
        return {
          status: 'error',
          fastModel,
          reasoningModel,
          findings: [],
          findingsAccepted: 0,
          findingsQuarantined: 0,
          retriesUsed,
          message: `Token Factory endpoint returned HTTP ${response.status}. Deterministic results remain intact.`,
        };
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        lastError = 'Token Factory response omitted string message content.';
        continue;
      }

      const parsed = parseJsonStrict(content);
      if (!parsed) {
        lastError = 'Token Factory response failed strict JSON schema validation.';
        continue;
      }

      const normalized = validateAndNormalizeCandidates(parsed.findings, baseline.text, docsById, selectedTier);
      return {
        status: normalized.quarantined > 0 ? 'partial_review' : 'ok',
        fastModel,
        reasoningModel,
        findings: normalized.findings,
        findingsAccepted: normalized.accepted,
        findingsQuarantined: normalized.quarantined,
        retriesUsed,
        message:
          normalized.quarantined > 0
            ? `Validated ${normalized.accepted} span(s) via ${selectedModel}; quarantined ${normalized.quarantined} finding(s) for review.`
            : `Validated ${normalized.accepted} finding(s) via ${selectedModel} (${selectedTier} tier).`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Request failed';
      // Never echo credentials if an upstream error includes request headers.
      lastError = msg.replaceAll(apiKey, '[REDACTED]');
      if (/redirect/i.test(lastError) || attempt === 1) {
        break;
      }
    } finally {
      clearTimeout(timer);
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
  };
}
