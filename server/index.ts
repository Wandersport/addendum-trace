import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseBoqSchedule } from '../src/engine/import.ts';
import { sanitizeExternalUrl } from '../src/engine/export.ts';
import { traceTender } from '../src/engine/tracer.ts';
import type {
  BoqLineAdjustment,
  ExternalStandardEvidence,
  IntegrationReport,
  ReviewDecision,
  TenderDocumentInput,
  TraceRequest,
} from '../src/engine/types.ts';
import {
  DEFAULT_TAVILY_URL,
  isAllowedNebiusAiCloudEndpoint,
  isAllowedTokenFactoryEndpoint,
  isValidModelId,
  normalizeAndValidateChatEndpoint,
  parseAiCloudAllowedOrigins,
  resolveBudgetConfig,
  safeAdapterEndpointLabel,
  SELECTABLE_MODEL_OPTIONS,
  summarizeTraceAttempts,
  UNCONFIGURED_AI_CLOUD_LABEL,
  type BudgetConfigInput,
  type ProviderTraceEntry,
} from '../src/engine/providerTrace.ts';
import {
  DEFAULT_LEDGER_PATH,
  DurableBudgetLedger,
} from './durableLedger.ts';
import { loadLocalEnvFile } from './env.ts';
import {
  analyzeWithNebiusAiCloud,
  DEFAULT_NEBIUS_AI_CLOUD_BASE_URL,
} from './nebiusAiCloudClient.ts';
import {
  analyzeWithNebiusTokenFactory,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
} from './nebiusClient.ts';
import { groundStandardsWithTavily } from './tavilyClient.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ADDENDA = 25;
const MAX_DOC_TEXT_CHARS = 500_000;
const MAX_TOTAL_DOC_TEXT_CHARS = 1_500_000;
const MAX_BOQ_CSV_CHARS = 500_000;
const MAX_BOQ_ROWS = 500;
const MAX_DECISIONS = 200;
const MAX_ADJUSTMENTS = 500;
const MAX_FIXTURES = 50;
const MAX_ID_CHARS = 128;
const MAX_SHORT_TEXT = 300;
const MAX_DOC_TITLE = 500;
const MAX_NOTE_CHARS = 1000;
const MAX_NUMERIC_AMOUNT = 1_000_000_000_000;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_DECISION_STATUSES = new Set<ReviewDecision['status']>([
  'accepted',
  'overridden',
  'no_impact',
  'deferred',
]);
const ALLOWED_FIXTURE_KEYS = new Set([
  'code',
  'status',
  'title',
  'url',
  'fetchedAt',
  'snippet',
  'snippetSha256',
  'clauseIds',
  'provider',
]);

export interface ServerConfig {
  nebiusApiKey?: string;
  nebiusBaseUrl?: string;
  nebiusFastModel?: string;
  nebiusReasoningModel?: string;
  nebiusAiCloudApiKey?: string;
  nebiusAiCloudBaseUrl?: string;
  nebiusAiCloudAllowedOrigins?: string | string[];
  nebiusAiCloudFastModel?: string;
  nebiusAiCloudReasoningModel?: string;
  tavilyApiKey?: string;
  tavilyEndpointUrl?: string;
  budget?: BudgetConfigInput;
  usdHardCap?: unknown;
  modelRatesJson?: unknown;
  tavilyUsdPerRequest?: unknown;
  ledgerPath?: string;
  lockTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type OriginCheck =
  | { allowed: true; origin: string | null }
  | { allowed: false; origin: null };

function checkLoopbackOrigin(originHeader: string | string[] | undefined): OriginCheck {
  if (originHeader === undefined) {
    return { allowed: true, origin: null };
  }
  if (Array.isArray(originHeader)) {
    if (originHeader.length !== 1) {
      return { allowed: false, origin: null };
    }
    return checkLoopbackOrigin(originHeader[0]);
  }
  if (typeof originHeader !== 'string' || originHeader.length === 0 || originHeader.length > 200) {
    return { allowed: false, origin: null };
  }
  if (originHeader === 'null' || originHeader !== originHeader.trim()) {
    return { allowed: false, origin: null };
  }
  try {
    const parsed = new URL(originHeader);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '[::1]') &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.origin === originHeader
    ) {
      return { allowed: true, origin: originHeader };
    }
  } catch {
    return { allowed: false, origin: null };
  }
  return { allowed: false, origin: null };
}

function isJsonContentType(header: string | string[] | undefined): boolean {
  const raw = Array.isArray(header) ? header[0] : header;
  if (!raw || typeof raw !== 'string') {
    return false;
  }
  const mediaType = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json';
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  allowOrigin: string | null,
  extraHeaders: Record<string, string> = {},
  afterEnd?: () => void,
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };
  if (allowOrigin) {
    headers['Access-Control-Allow-Origin'] = allowOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Vary'] = 'Origin';
  }
  res.writeHead(statusCode, headers);
  if (statusCode === 204) {
    res.end(undefined, afterEnd);
    return;
  }
  res.end(JSON.stringify(body), afterEnd);
}

function readJsonBody(
  req: IncomingMessage,
): Promise<
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string; closeConnection?: boolean }
> {
  const contentLengthRaw = req.headers['content-length'];
  const contentLengthHeader = Array.isArray(contentLengthRaw) ? contentLengthRaw[0] : contentLengthRaw;
  if (typeof contentLengthHeader === 'string' && contentLengthHeader.trim() !== '') {
    const declaredBytes = Number(contentLengthHeader.trim());
    if (!Number.isInteger(declaredBytes) || declaredBytes < 0) {
      return Promise.resolve({ ok: false, status: 400, error: 'Invalid Content-Length header.' });
    }
    if (declaredBytes > MAX_BODY_BYTES) {
      req.pause();
      return Promise.resolve({
        ok: false,
        status: 413,
        error: 'Request payload exceeds 2 MB limit.',
        closeConnection: true,
      });
    }
  }

  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      value:
        | { ok: true; data: unknown }
        | { ok: false; status: number; error: string; closeConnection?: boolean },
    ) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    req.on('data', (chunk) => {
      if (settled) {
        return;
      }
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        req.pause();
        finish({
          ok: false,
          status: 413,
          error: 'Request payload exceeds 2 MB limit.',
          closeConnection: true,
        });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) {
        return;
      }
      if (totalBytes === 0) {
        finish({ ok: false, status: 400, error: 'Request body must be valid JSON.' });
        return;
      }
      try {
        const merged = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
        const parsed: unknown = JSON.parse(text);
        finish({ ok: true, data: parsed });
      } catch {
        finish({ ok: false, status: 400, error: 'Invalid JSON request body.' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: 'Failed while reading request body.' });
    });
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isBoundedString(value: unknown, minLen: number, maxLen: number): value is string {
  return typeof value === 'string' && value.length >= minLen && value.length <= maxLen;
}

function isNonEmptyTrimmedString(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

function validateDocument(
  raw: unknown,
  expectedKind: 'baseline' | 'addendum',
  label: string,
): { ok: true; doc: TenderDocumentInput } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${label} must be an object.` };
  }
  if (!isNonEmptyTrimmedString(raw['id'], MAX_ID_CHARS)) {
    return { ok: false, error: `${label}.id must be a non-empty string up to ${MAX_ID_CHARS} characters.` };
  }
  if (raw['kind'] !== expectedKind) {
    return { ok: false, error: `${label}.kind must be "${expectedKind}".` };
  }
  const seq = raw['addendumSeq'];
  if (typeof seq !== 'number' || !Number.isInteger(seq)) {
    return { ok: false, error: `${label}.addendumSeq must be an integer.` };
  }
  if (expectedKind === 'baseline' && seq !== 0) {
    return { ok: false, error: 'baseline.addendumSeq must be 0.' };
  }
  if (expectedKind === 'addendum' && (seq < 1 || seq > 1000)) {
    return { ok: false, error: `${label}.addendumSeq must be between 1 and 1000.` };
  }
  if (!isBoundedString(raw['title'], 0, MAX_DOC_TITLE)) {
    return { ok: false, error: `${label}.title must be a string up to ${MAX_DOC_TITLE} characters.` };
  }
  if (!isBoundedString(raw['reference'], 0, 200)) {
    return { ok: false, error: `${label}.reference must be a string up to 200 characters.` };
  }
  if (!isBoundedString(raw['issuedDate'], 0, 64)) {
    return { ok: false, error: `${label}.issuedDate must be a string up to 64 characters.` };
  }
  if (!isBoundedString(raw['text'], 0, MAX_DOC_TEXT_CHARS)) {
    return { ok: false, error: `${label}.text must be a string up to ${MAX_DOC_TEXT_CHARS} characters.` };
  }

  return {
    ok: true,
    doc: {
      id: raw['id'],
      kind: expectedKind,
      addendumSeq: seq,
      title: raw['title'],
      reference: raw['reference'],
      issuedDate: raw['issuedDate'],
      text: raw['text'],
    },
  };
}

function validateRationalRatio(
  raw: unknown,
  label: string,
): { ok: true; value: { numerator: number; denominator: number } } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: `${label} must be an object with positive integer numerator and denominator.` };
  }
  const num = raw['numerator'];
  const den = raw['denominator'];
  if (
    typeof num !== 'number' ||
    typeof den !== 'number' ||
    !Number.isSafeInteger(num) ||
    !Number.isSafeInteger(den) ||
    num <= 0 ||
    den <= 0 ||
    num > MAX_NUMERIC_AMOUNT ||
    den > MAX_NUMERIC_AMOUNT
  ) {
    return { ok: false, error: `${label} numerator and denominator must be positive integers up to ${MAX_NUMERIC_AMOUNT}.` };
  }
  return { ok: true, value: { numerator: num, denominator: den } };
}

function validateReviewDecisions(
  raw: unknown,
): { ok: true; value: Record<string, ReviewDecision> | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'reviewDecisions must be an object.' };
  }
  const keys = Object.keys(raw);
  if (keys.length > MAX_DECISIONS) {
    return { ok: false, error: `reviewDecisions exceeds maximum of ${MAX_DECISIONS} entries.` };
  }
  const output: Record<string, ReviewDecision> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key) || !isNonEmptyTrimmedString(key, MAX_ID_CHARS)) {
      return { ok: false, error: `Invalid reviewDecisions key "${key}".` };
    }
    const item = raw[key];
    if (!isPlainObject(item)) {
      return { ok: false, error: `reviewDecisions["${key}"] must be an object.` };
    }
    if (!isNonEmptyTrimmedString(item['findingId'], MAX_ID_CHARS) || item['findingId'] !== key) {
      return { ok: false, error: `reviewDecisions["${key}"].findingId must match its key.` };
    }
    const status = item['status'];
    if (typeof status !== 'string' || !VALID_DECISION_STATUSES.has(status as ReviewDecision['status'])) {
      return { ok: false, error: `reviewDecisions["${key}"].status is invalid.` };
    }
    if (!isBoundedString(item['note'], 0, MAX_NOTE_CHARS)) {
      return { ok: false, error: `reviewDecisions["${key}"].note must be a string up to ${MAX_NOTE_CHARS} characters.` };
    }
    if (!isBoundedString(item['decidedAt'], 0, 64)) {
      return { ok: false, error: `reviewDecisions["${key}"].decidedAt must be a string up to 64 characters.` };
    }

    const decision: ReviewDecision = {
      findingId: item['findingId'],
      status: status as ReviewDecision['status'],
      note: item['note'],
      decidedAt: item['decidedAt'],
    };

    if (item['overrideMultiplierFactor'] !== undefined) {
      const m = item['overrideMultiplierFactor'];
      if (typeof m !== 'number' || !Number.isFinite(m) || m <= 0 || m > 10000) {
        return { ok: false, error: `reviewDecisions["${key}"].overrideMultiplierFactor must be a number in (0, 10000].` };
      }
      decision.overrideMultiplierFactor = m;
    }
    if (item['overrideMultiplierRatio'] !== undefined) {
      const ratioCheck = validateRationalRatio(
        item['overrideMultiplierRatio'],
        `reviewDecisions["${key}"].overrideMultiplierRatio`,
      );
      if (!ratioCheck.ok) {
        return ratioCheck;
      }
      decision.overrideMultiplierRatio = ratioCheck.value;
    }
    if (item['basisHash'] !== undefined) {
      if (!isBoundedString(item['basisHash'], 1, 128)) {
        return { ok: false, error: `reviewDecisions["${key}"].basisHash must be a string up to 128 characters.` };
      }
      decision.basisHash = item['basisHash'];
    }
    if (item['overrideQtyMilli'] !== undefined) {
      const q = item['overrideQtyMilli'];
      if (typeof q !== 'number' || !Number.isInteger(q) || q < 0 || q > MAX_NUMERIC_AMOUNT) {
        return { ok: false, error: `reviewDecisions["${key}"].overrideQtyMilli must be a non-negative integer.` };
      }
      decision.overrideQtyMilli = q;
    }
    if (item['overrideFlatFeeCents'] !== undefined) {
      const fee = item['overrideFlatFeeCents'];
      if (typeof fee !== 'number' || !Number.isInteger(fee) || fee < 0 || fee > MAX_NUMERIC_AMOUNT) {
        return { ok: false, error: `reviewDecisions["${key}"].overrideFlatFeeCents must be a non-negative integer.` };
      }
      decision.overrideFlatFeeCents = fee;
    }

    output[key] = decision;
  }
  return { ok: true, value: output };
}

function validateLineAdjustments(
  raw: unknown,
): { ok: true; value: Record<string, BoqLineAdjustment> | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'lineAdjustments must be an object.' };
  }
  const keys = Object.keys(raw);
  if (keys.length > MAX_ADJUSTMENTS) {
    return { ok: false, error: `lineAdjustments exceeds maximum of ${MAX_ADJUSTMENTS} entries.` };
  }
  const output: Record<string, BoqLineAdjustment> = {};
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key) || !isNonEmptyTrimmedString(key, MAX_ID_CHARS)) {
      return { ok: false, error: `Invalid lineAdjustments key "${key}".` };
    }
    const item = raw[key];
    if (!isPlainObject(item)) {
      return { ok: false, error: `lineAdjustments["${key}"] must be an object.` };
    }
    const adj: BoqLineAdjustment = {};
    if (item['multiplierFactor'] !== undefined) {
      const m = item['multiplierFactor'];
      if (typeof m !== 'number' || !Number.isFinite(m) || m <= 0 || m > 10000) {
        return { ok: false, error: `lineAdjustments["${key}"].multiplierFactor must be a number in (0, 10000].` };
      }
      adj.multiplierFactor = m;
    }
    if (item['multiplierRatio'] !== undefined) {
      const ratioCheck = validateRationalRatio(
        item['multiplierRatio'],
        `lineAdjustments["${key}"].multiplierRatio`,
      );
      if (!ratioCheck.ok) {
        return ratioCheck;
      }
      adj.multiplierRatio = ratioCheck.value;
    }
    if (item['basisHash'] !== undefined) {
      if (!isBoundedString(item['basisHash'], 1, 128)) {
        return { ok: false, error: `lineAdjustments["${key}"].basisHash must be a string up to 128 characters.` };
      }
      adj.basisHash = item['basisHash'];
    }
    if (item['revisedQtyMilli'] !== undefined) {
      const q = item['revisedQtyMilli'];
      if (typeof q !== 'number' || !Number.isInteger(q) || q < 0 || q > MAX_NUMERIC_AMOUNT) {
        return { ok: false, error: `lineAdjustments["${key}"].revisedQtyMilli must be a non-negative integer.` };
      }
      adj.revisedQtyMilli = q;
    }
    if (item['additionalFeeCents'] !== undefined) {
      const fee = item['additionalFeeCents'];
      if (typeof fee !== 'number' || !Number.isInteger(fee) || fee < 0 || fee > MAX_NUMERIC_AMOUNT) {
        return { ok: false, error: `lineAdjustments["${key}"].additionalFeeCents must be a non-negative integer.` };
      }
      adj.additionalFeeCents = fee;
    }
    if (item['excludeImpact'] !== undefined) {
      if (typeof item['excludeImpact'] !== 'boolean') {
        return { ok: false, error: `lineAdjustments["${key}"].excludeImpact must be a boolean.` };
      }
      adj.excludeImpact = item['excludeImpact'];
    }
    if (item['note'] !== undefined) {
      if (!isBoundedString(item['note'], 0, MAX_NOTE_CHARS)) {
        return { ok: false, error: `lineAdjustments["${key}"].note must be a string up to ${MAX_NOTE_CHARS} characters.` };
      }
      adj.note = item['note'];
    }
    output[key] = adj;
  }
  return { ok: true, value: output };
}

function validateOfflineFixtures(
  raw: unknown,
  useOfflineSampleFixtures: boolean,
): { ok: true; value: ExternalStandardEvidence[] | undefined } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (!useOfflineSampleFixtures) {
    return {
      ok: false,
      error: 'Client-supplied externalStandards are rejected unless useOfflineSampleFixtures is true with offline_sample_fixture entries only.',
    };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'externalStandards must be an array.' };
  }
  if (raw.length > MAX_FIXTURES) {
    return { ok: false, error: `externalStandards exceeds maximum of ${MAX_FIXTURES} entries.` };
  }
  const output: ExternalStandardEvidence[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `externalStandards[${i}] must be an object.` };
    }
    for (const key of Object.keys(item)) {
      if (!ALLOWED_FIXTURE_KEYS.has(key)) {
        return { ok: false, error: `externalStandards[${i}] contains unexpected property "${key}".` };
      }
    }
    if (item['status'] !== 'offline_sample_fixture' || item['provider'] !== 'fixture') {
      return {
        ok: false,
        error: `externalStandards[${i}] must have status "offline_sample_fixture" and provider "fixture".`,
      };
    }
    if (!isNonEmptyTrimmedString(item['code'], MAX_ID_CHARS)) {
      return { ok: false, error: `externalStandards[${i}].code must be a non-empty string.` };
    }
    if (!isBoundedString(item['title'], 0, MAX_DOC_TITLE)) {
      return { ok: false, error: `externalStandards[${i}].title must be a string up to ${MAX_DOC_TITLE} characters.` };
    }
    if (!isBoundedString(item['snippet'], 0, 1000)) {
      return { ok: false, error: `externalStandards[${i}].snippet must be a string up to 1000 characters.` };
    }
    let safeUrl: string | null = null;
    if (item['url'] !== null) {
      if (typeof item['url'] !== 'string') {
        return { ok: false, error: `externalStandards[${i}].url must be null or an HTTP(S) URL string.` };
      }
      safeUrl = sanitizeExternalUrl(item['url']);
      if (!safeUrl) {
        return { ok: false, error: `externalStandards[${i}].url must be a valid HTTP(S) URL without credentials.` };
      }
    }
    if (item['fetchedAt'] !== null && !isBoundedString(item['fetchedAt'], 0, 64)) {
      return { ok: false, error: `externalStandards[${i}].fetchedAt must be null or a string.` };
    }
    if (item['snippetSha256'] !== null && !isBoundedString(item['snippetSha256'], 0, 128)) {
      return { ok: false, error: `externalStandards[${i}].snippetSha256 must be null or a string.` };
    }
    if (
      !Array.isArray(item['clauseIds']) ||
      item['clauseIds'].length > 50 ||
      !item['clauseIds'].every((id) => isNonEmptyTrimmedString(id, MAX_ID_CHARS))
    ) {
      return { ok: false, error: `externalStandards[${i}].clauseIds must be an array of clause ID strings.` };
    }

    output.push({
      code: item['code'],
      status: 'offline_sample_fixture',
      title: item['title'],
      url: safeUrl,
      fetchedAt: item['fetchedAt'],
      snippet: item['snippet'],
      snippetSha256: item['snippetSha256'],
      clauseIds: item['clauseIds'] as string[],
      provider: 'fixture',
    });
  }
  return { ok: true, value: output };
}

function validateTraceRequest(
  raw: unknown,
): { ok: true; data: TraceRequest } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  if (raw['externalAiFindings'] !== undefined) {
    return {
      ok: false,
      error: 'Client-supplied externalAiFindings are not accepted. Use useNebius: true for server-side extraction.',
    };
  }

  for (const forbiddenOverride of [
    'apiKey',
    'nebiusApiKey',
    'nebiusAiCloudApiKey',
    'tavilyApiKey',
    'usdHardCap',
    'usdCap',
    'modelRates',
    'modelRatesJson',
    'tavilyUsdPerRequest',
    'ledgerPath',
  ]) {
    if (raw[forbiddenOverride] !== undefined) {
      return {
        ok: false,
        error: `Client-supplied "${forbiddenOverride}" is not accepted. Configure keys, rates, and caps only in local server .env.`,
      };
    }
  }

  let nebiusProvider: 'token_factory' | 'ai_cloud' = 'token_factory';
  if (raw['nebiusProvider'] !== undefined) {
    if (raw['nebiusProvider'] !== 'token_factory' && raw['nebiusProvider'] !== 'ai_cloud') {
      return {
        ok: false,
        error: 'nebiusProvider must be "token_factory" or "ai_cloud".',
      };
    }
    nebiusProvider = raw['nebiusProvider'];
  }

  let selectedModel: string | undefined;
  if (raw['selectedModel'] !== undefined && raw['selectedModel'] !== null && raw['selectedModel'] !== '') {
    if (!isValidModelId(raw['selectedModel'])) {
      return {
        ok: false,
        error: 'selectedModel must be a valid model identifier string (no whitespace, control chars, or path traversal).',
      };
    }
    selectedModel = raw['selectedModel'];
  }

  if (raw['useNebius'] !== undefined && typeof raw['useNebius'] !== 'boolean') {
    return { ok: false, error: 'useNebius must be an exact boolean.' };
  }
  if (raw['lookupStandards'] !== undefined && typeof raw['lookupStandards'] !== 'boolean') {
    return { ok: false, error: 'lookupStandards must be an exact boolean.' };
  }
  if (
    raw['useOfflineSampleFixtures'] !== undefined &&
    typeof raw['useOfflineSampleFixtures'] !== 'boolean'
  ) {
    return { ok: false, error: 'useOfflineSampleFixtures must be an exact boolean.' };
  }

  const useNebius = raw['useNebius'] === true;
  const lookupStandards = raw['lookupStandards'] === true;
  const useOfflineSampleFixtures = raw['useOfflineSampleFixtures'] === true;

  if (!isNonEmptyTrimmedString(raw['caseId'], MAX_ID_CHARS)) {
    return { ok: false, error: `caseId must be a non-empty string up to ${MAX_ID_CHARS} characters.` };
  }
  if (!isNonEmptyTrimmedString(raw['title'], MAX_SHORT_TEXT)) {
    return { ok: false, error: `title must be a non-empty string up to ${MAX_SHORT_TEXT} characters.` };
  }
  if (!isBoundedString(raw['buyer'], 0, MAX_SHORT_TEXT)) {
    return { ok: false, error: `buyer must be a string up to ${MAX_SHORT_TEXT} characters.` };
  }
  if (raw['jurisdiction'] !== 'EU' && raw['jurisdiction'] !== 'US') {
    return { ok: false, error: 'jurisdiction must be "EU" or "US".' };
  }
  if (!isBoundedString(raw['referenceCode'], 0, MAX_ID_CHARS)) {
    return { ok: false, error: `referenceCode must be a string up to ${MAX_ID_CHARS} characters.` };
  }
  if (raw['currency'] !== 'EUR' && raw['currency'] !== 'USD') {
    return { ok: false, error: 'currency must be "EUR" or "USD".' };
  }
  if (!isBoundedString(raw['boqCsv'], 0, MAX_BOQ_CSV_CHARS)) {
    return { ok: false, error: `boqCsv must be a string up to ${MAX_BOQ_CSV_CHARS} characters.` };
  }
  let targetMarginBps: number | undefined;
  if (raw['targetMarginBps'] !== undefined) {
    const t = raw['targetMarginBps'];
    if (typeof t !== 'number' || !Number.isFinite(t) || t < -2000 || t > 8000) {
      return { ok: false, error: 'targetMarginBps must be a finite number between -2000 and 8000.' };
    }
    targetMarginBps = t;
  }

  const baseCheck = validateDocument(raw['baseline'], 'baseline', 'baseline');
  if (!baseCheck.ok) {
    return baseCheck;
  }

  if (!Array.isArray(raw['addenda'])) {
    return { ok: false, error: 'addenda must be an array.' };
  }
  if (raw['addenda'].length > MAX_ADDENDA) {
    return { ok: false, error: `addenda exceeds maximum of ${MAX_ADDENDA} documents.` };
  }

  const seenDocIds = new Set<string>([baseCheck.doc.id]);
  const seenSeqs = new Set<number>();
  let totalDocChars = baseCheck.doc.text.length;
  const addenda: TenderDocumentInput[] = [];

  for (let i = 0; i < raw['addenda'].length; i += 1) {
    const docCheck = validateDocument(raw['addenda'][i], 'addendum', `addenda[${i}]`);
    if (!docCheck.ok) {
      return docCheck;
    }
    if (seenDocIds.has(docCheck.doc.id)) {
      return { ok: false, error: `Duplicate document id "${docCheck.doc.id}".` };
    }
    if (seenSeqs.has(docCheck.doc.addendumSeq)) {
      return { ok: false, error: `Duplicate addendumSeq ${docCheck.doc.addendumSeq}.` };
    }
    seenDocIds.add(docCheck.doc.id);
    seenSeqs.add(docCheck.doc.addendumSeq);
    totalDocChars += docCheck.doc.text.length;
    if (totalDocChars > MAX_TOTAL_DOC_TEXT_CHARS) {
      return { ok: false, error: `Combined document text exceeds ${MAX_TOTAL_DOC_TEXT_CHARS} characters.` };
    }
    addenda.push(docCheck.doc);
  }

  const decisionsCheck = validateReviewDecisions(raw['reviewDecisions']);
  if (!decisionsCheck.ok) {
    return decisionsCheck;
  }
  const adjustmentsCheck = validateLineAdjustments(raw['lineAdjustments']);
  if (!adjustmentsCheck.ok) {
    return adjustmentsCheck;
  }
  const fixturesCheck = validateOfflineFixtures(raw['externalStandards'], useOfflineSampleFixtures);
  if (!fixturesCheck.ok) {
    return fixturesCheck;
  }

  return {
    ok: true,
    data: {
      caseId: raw['caseId'],
      title: raw['title'],
      buyer: raw['buyer'],
      jurisdiction: raw['jurisdiction'],
      referenceCode: raw['referenceCode'],
      currency: raw['currency'],
      baseline: baseCheck.doc,
      addenda,
      boqCsv: raw['boqCsv'],
      targetMarginBps,
      reviewDecisions: decisionsCheck.value,
      lineAdjustments: adjustmentsCheck.value,
      useNebius,
      nebiusProvider,
      selectedModel,
      lookupStandards,
      useOfflineSampleFixtures,
      externalStandards: fixturesCheck.value,
    },
  };
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function pickBudgetInput(
  configBudget: BudgetConfigInput | undefined,
  field: keyof BudgetConfigInput,
  envKey: string,
): unknown {
  if (configBudget && hasOwn(configBudget, field)) {
    return configBudget[field];
  }
  return process.env[envKey];
}

function firstNonBlank(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function pickConfigString(
  config: ServerConfig,
  key: keyof ServerConfig,
  fallbackEnvKeys: string[],
): string | undefined {
  if (hasOwn(config, key)) {
    const val = config[key];
    return typeof val === 'string' ? val.trim() : undefined;
  }
  return firstNonBlank(...fallbackEnvKeys.map((k) => process.env[k]));
}

export function isAllowedLoopbackHost(raw: string | undefined): boolean {
  if (typeof raw !== 'string') {
    return false;
  }
  const normalized = raw.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '[::1]'
  );
}

export function normalizeLoopbackBindHost(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  return normalized === '[::1]' ? '::1' : normalized;
}

export function resolveServerPort(
  raw: string | undefined,
): { ok: true; port: number } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, port: 8787 };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'PORT must be a non-empty integer between 1 and 65535.' };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1 || num > 65535) {
    return { ok: false, error: 'PORT must be between 1 and 65535.' };
  }
  return { ok: true, port: num };
}

function sanitizeConfiguredModelId(raw: string): { label: string; valid: boolean } {
  return isValidModelId(raw) ? { label: raw, valid: true } : { label: '[invalid model redacted]', valid: false };
}

export function createAddendumTraceServer(config: ServerConfig = {}): Server {
  const nebiusApiKey = hasOwn(config, 'nebiusApiKey') ? config.nebiusApiKey : process.env['NEBIUS_API_KEY'];
  const nebiusBaseUrl =
    pickConfigString(config, 'nebiusBaseUrl', ['NEBIUS_BASE_URL']) || DEFAULT_NEBIUS_BASE_URL;
  const nebiusFastModel =
    pickConfigString(config, 'nebiusFastModel', ['NEBIUS_MODEL_FAST', 'NEBIUS_MODEL']) ||
    DEFAULT_NEBIUS_FAST_MODEL;
  const nebiusReasoningModel =
    pickConfigString(config, 'nebiusReasoningModel', ['NEBIUS_MODEL_REASONING']) ||
    DEFAULT_NEBIUS_REASONING_MODEL;

  const nebiusAiCloudApiKey = hasOwn(config, 'nebiusAiCloudApiKey')
    ? config.nebiusAiCloudApiKey
    : process.env['NEBIUS_AI_CLOUD_API_KEY'];
  const nebiusAiCloudBaseUrl =
    pickConfigString(config, 'nebiusAiCloudBaseUrl', ['NEBIUS_AI_CLOUD_BASE_URL']) ||
    DEFAULT_NEBIUS_AI_CLOUD_BASE_URL;
  const aiCloudOriginsRaw = hasOwn(config, 'nebiusAiCloudAllowedOrigins')
    ? Array.isArray(config.nebiusAiCloudAllowedOrigins)
      ? config.nebiusAiCloudAllowedOrigins.join(',')
      : config.nebiusAiCloudAllowedOrigins
    : process.env['NEBIUS_AI_CLOUD_ALLOWED_ORIGINS'];
  const aiCloudOriginsParsed = parseAiCloudAllowedOrigins(aiCloudOriginsRaw);
  const nebiusAiCloudFastModel =
    pickConfigString(config, 'nebiusAiCloudFastModel', [
      'NEBIUS_AI_CLOUD_MODEL_FAST',
      'NEBIUS_AI_CLOUD_MODEL',
    ]) || DEFAULT_NEBIUS_FAST_MODEL;
  const nebiusAiCloudReasoningModel =
    pickConfigString(config, 'nebiusAiCloudReasoningModel', ['NEBIUS_AI_CLOUD_MODEL_REASONING']) ||
    DEFAULT_NEBIUS_REASONING_MODEL;

  const tavilyApiKey = hasOwn(config, 'tavilyApiKey') ? config.tavilyApiKey : process.env['TAVILY_API_KEY'];
  const tavilyEndpointUrl =
    pickConfigString(config, 'tavilyEndpointUrl', ['TAVILY_ENDPOINT_URL']) || DEFAULT_TAVILY_URL;

  const usdHardCap = hasOwn(config, 'usdHardCap') ? config.usdHardCap : process.env['USD_HARD_CAP'];
  const modelRatesJson = hasOwn(config, 'modelRatesJson')
    ? config.modelRatesJson
    : process.env['PROVIDER_MODEL_RATES_JSON'];
  const tavilyUsdPerRequest = hasOwn(config, 'tavilyUsdPerRequest')
    ? config.tavilyUsdPerRequest
    : process.env['TAVILY_USD_PER_REQUEST'];
  const ledgerPath = hasOwn(config, 'ledgerPath')
    ? (config.ledgerPath === undefined ? DEFAULT_LEDGER_PATH : config.ledgerPath)
    : (process.env['BUDGET_LEDGER_PATH'] !== undefined
        ? process.env['BUDGET_LEDGER_PATH']
        : DEFAULT_LEDGER_PATH);

  // Single durable ledger enforces fail-closed request, token, and USD $1.00 caps across models, adapters, retries, restarts, and concurrent calls.
  const budgetLedger = new DurableBudgetLedger({
    ledgerPath,
    budgetConfig: resolveBudgetConfig({
      nebiusMaxRequests: pickBudgetInput(config.budget, 'nebiusMaxRequests', 'NEBIUS_MAX_REQUESTS'),
      nebiusMaxTokensBudget: pickBudgetInput(
        config.budget,
        'nebiusMaxTokensBudget',
        'NEBIUS_MAX_TOKENS_BUDGET',
      ),
      nebiusMaxOutputTokens: pickBudgetInput(
        config.budget,
        'nebiusMaxOutputTokens',
        'NEBIUS_MAX_OUTPUT_TOKENS',
      ),
      tavilyMaxRequests: pickBudgetInput(config.budget, 'tavilyMaxRequests', 'TAVILY_MAX_REQUESTS'),
    }),
    usdHardCap,
    modelRatesJson,
    tavilyUsdPerRequest,
    lockTimeoutMs: config.lockTimeoutMs,
  });

  const tokenFactoryEndpointCheck = normalizeAndValidateChatEndpoint(
    nebiusBaseUrl,
    isAllowedTokenFactoryEndpoint,
  );
  const aiCloudEndpointCheck = normalizeAndValidateChatEndpoint(
    nebiusAiCloudBaseUrl,
    (endpointUrl) =>
      aiCloudOriginsParsed.valid && isAllowedNebiusAiCloudEndpoint(endpointUrl, aiCloudOriginsParsed.origins),
  );
  const tokenFactoryBaseUrlLabel = safeAdapterEndpointLabel(nebiusBaseUrl, 'token_factory');
  const aiCloudBaseUrlLabel = nebiusAiCloudBaseUrl
    ? safeAdapterEndpointLabel(nebiusAiCloudBaseUrl, 'ai_cloud', aiCloudOriginsParsed.origins)
    : UNCONFIGURED_AI_CLOUD_LABEL;
  const tavilyEndpointLabel = safeAdapterEndpointLabel(tavilyEndpointUrl, 'tavily');
  const tfFastSanitized = sanitizeConfiguredModelId(nebiusFastModel);
  const tfReasonSanitized = sanitizeConfiguredModelId(nebiusReasoningModel);
  const acFastSanitized = sanitizeConfiguredModelId(nebiusAiCloudFastModel);
  const acReasonSanitized = sanitizeConfiguredModelId(nebiusAiCloudReasoningModel);
  const tokenFactoryEndpointAllowed = tokenFactoryEndpointCheck.ok;
  const aiCloudEndpointAllowed = Boolean(nebiusAiCloudBaseUrl) && aiCloudEndpointCheck.ok;

  return createServer(async (req, res) => {
    const originCheck = checkLoopbackOrigin(req.headers['origin']);
    if (!originCheck.allowed) {
      sendJson(
        res,
        403,
        { error: 'Origin not allowed. Only loopback web origins are accepted.' },
        null,
      );
      return;
    }

    const allowOrigin = originCheck.origin;
    const method = (req.method ?? 'GET').toUpperCase();
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL.' }, allowOrigin);
      return;
    }

    try {
      if (method === 'OPTIONS') {
        sendJson(res, 204, {}, allowOrigin);
        return;
      }

      if (pathname === '/health') {
        if (method !== 'GET') {
          sendJson(
            res,
            405,
            { error: 'Method not allowed. Use GET /health.' },
            allowOrigin,
            { Allow: 'GET, OPTIONS' },
          );
          return;
        }
        sendJson(
          res,
          200,
          {
            ok: true,
            service: 'addendum-trace-server',
            nebiusConfigured: Boolean(nebiusApiKey && nebiusApiKey.trim().length > 0),
            nebiusAiCloudConfigured: Boolean(nebiusAiCloudApiKey && nebiusAiCloudApiKey.trim().length > 0),
            tavilyConfigured: Boolean(tavilyApiKey && tavilyApiKey.trim().length > 0),
            nebiusBaseUrl: tokenFactoryBaseUrlLabel,
            nebiusAiCloudBaseUrl: aiCloudBaseUrlLabel,
            tavilyEndpointUrl: tavilyEndpointLabel,
            configuredModelFast: tfFastSanitized.label,
            configuredModelReasoning: tfReasonSanitized.label,
            adapters: {
              token_factory: {
                keyConfigured: Boolean(nebiusApiKey && nebiusApiKey.trim().length > 0),
                baseUrl: tokenFactoryBaseUrlLabel,
                endpointAllowed: tokenFactoryEndpointAllowed,
                fastModel: tfFastSanitized.label,
                reasoningModel: tfReasonSanitized.label,
                modelConfigValid: tfFastSanitized.valid && tfReasonSanitized.valid,
              },
              ai_cloud: {
                keyConfigured: Boolean(nebiusAiCloudApiKey && nebiusAiCloudApiKey.trim().length > 0),
                baseUrl: aiCloudBaseUrlLabel,
                endpointConfigured: Boolean(nebiusAiCloudBaseUrl),
                endpointAllowed: aiCloudEndpointAllowed,
                allowedOriginsConfigured: aiCloudOriginsParsed.origins.length,
                allowedOriginsValid: aiCloudOriginsParsed.valid,
                allowedOriginsErrors: aiCloudOriginsParsed.errors,
                fastModel: acFastSanitized.label,
                reasoningModel: acReasonSanitized.label,
                modelConfigValid: acFastSanitized.valid && acReasonSanitized.valid,
              },
            },
            modelCatalog: SELECTABLE_MODEL_OPTIONS.map((item) => ({
              id: item.id,
              label: item.label,
              modelId: item.modelId,
              availability: item.availability,
              isCandidate: item.isCandidate,
            })),
            budget: budgetLedger.snapshot(),
          },
          allowOrigin,
        );
        return;
      }

      if (pathname === '/tenders/trace') {
        if (method !== 'POST') {
          sendJson(
            res,
            405,
            { error: 'Method not allowed. Use POST /tenders/trace.' },
            allowOrigin,
            { Allow: 'POST, OPTIONS' },
          );
          return;
        }

        if (!isJsonContentType(req.headers['content-type'])) {
          sendJson(
            res,
            415,
            { error: 'Content-Type must be application/json.' },
            allowOrigin,
          );
          return;
        }

        const parsedBody = await readJsonBody(req);
        if (!parsedBody.ok) {
          const extra: Record<string, string> = parsedBody.closeConnection
            ? { Connection: 'close' }
            : {};
          sendJson(
            res,
            parsedBody.status,
            { error: parsedBody.error },
            allowOrigin,
            extra,
            parsedBody.closeConnection ? () => req.destroy() : undefined,
          );
          return;
        }

        const validated = validateTraceRequest(parsedBody.data);
        if (!validated.ok) {
          sendJson(res, 400, { error: validated.error }, allowOrigin);
          return;
        }

        const payload = validated.data;
        const parsedBoq = parseBoqSchedule(payload.boqCsv);
        if (
          parsedBoq.lines.length > MAX_BOQ_ROWS ||
          parsedBoq.errors.some((err) => err.column === 'row_limit')
        ) {
          sendJson(
            res,
            400,
            { error: `BoQ schedule exceeds maximum of ${MAX_BOQ_ROWS} rows.` },
            allowOrigin,
          );
          return;
        }
        if (
          (payload.useNebius === true || payload.lookupStandards === true) &&
          (parsedBoq.errors.length > 0 || parsedBoq.lines.length === 0)
        ) {
          const firstErr = parsedBoq.errors[0]?.message ?? 'Cost schedule contains zero valid rows.';
          sendJson(
            res,
            400,
            {
              error: `Cannot dispatch provider calls with invalid or partial ${parsedBoq.format.toUpperCase()} schedule (${parsedBoq.errors.length} error(s)): ${firstErr}`,
            },
            allowOrigin,
          );
          return;
        }

        const baseResult = traceTender(payload);
        if (
          (payload.useNebius === true || payload.lookupStandards === true) &&
          baseResult.csvErrors.length > 0
        ) {
          sendJson(
            res,
            400,
            {
              error: `Cannot dispatch provider calls with invalid or overflowing schedule (${baseResult.csvErrors.length} error(s)): ${baseResult.csvErrors[0]?.message ?? 'calculation error'}`,
            },
            allowOrigin,
          );
          return;
        }
        const boqLineIds = parsedBoq.lines.map((line) => line.lineId);

        const selectedProvider = payload.nebiusProvider ?? 'token_factory';
        const integration: IntegrationReport = {
          engineMode: 'server-deterministic',
          nebiusProvider: selectedProvider,
          selectedModel: payload.selectedModel ?? null,
          nebius: {
            requested: payload.useNebius === true,
            status: 'not_requested',
            providerAdapter: selectedProvider,
            selectedModel: payload.selectedModel ?? null,
            fastModel: selectedProvider === 'ai_cloud' ? nebiusAiCloudFastModel : nebiusFastModel,
            reasoningModel:
              selectedProvider === 'ai_cloud' ? nebiusAiCloudReasoningModel : nebiusReasoningModel,
            findingsAccepted: 0,
            findingsQuarantined: 0,
            retriesUsed: 0,
            message: `${selectedProvider === 'ai_cloud' ? 'Nebius AI Cloud' : 'Nebius Token Factory'} call was not requested.`,
          },
          tavily: {
            requested: payload.lookupStandards === true,
            status: 'not_requested',
            standardsChecked: 0,
            standardsRetrieved: 0,
            standardsVerified: 0,
            message: 'Tavily standard lookup was not requested.',
          },
        };

        let serverAiFindings: TraceRequest['externalAiFindings'] = [];
        let externalStandards = payload.externalStandards ?? [];
        const traceAttempts: ProviderTraceEntry[] = [];
        let nebiusRan = false;
        let tavilyRan = false;

        if (payload.useNebius === true) {
          const adapterRes =
            selectedProvider === 'ai_cloud'
              ? await analyzeWithNebiusAiCloud(
                  payload.baseline,
                  payload.addenda,
                  boqLineIds,
                  {
                    apiKey: nebiusAiCloudApiKey,
                    baseUrl: nebiusAiCloudBaseUrl,
                    allowedOrigins: aiCloudOriginsRaw,
                    fastModel: nebiusAiCloudFastModel,
                    reasoningModel: nebiusAiCloudReasoningModel,
                    selectedModel: payload.selectedModel,
                    durableLedger: budgetLedger,
                    fetchImpl: config.fetchImpl,
                  },
                )
              : await analyzeWithNebiusTokenFactory(
                  payload.baseline,
                  payload.addenda,
                  boqLineIds,
                  {
                    apiKey: nebiusApiKey,
                    baseUrl: nebiusBaseUrl,
                    fastModel: nebiusFastModel,
                    reasoningModel: nebiusReasoningModel,
                    selectedModel: payload.selectedModel,
                    durableLedger: budgetLedger,
                    fetchImpl: config.fetchImpl,
                  },
                );
          integration.nebius = {
            requested: true,
            status: adapterRes.status,
            providerAdapter: adapterRes.providerAdapter,
            selectedModel: adapterRes.selectedModel,
            fastModel: adapterRes.fastModel,
            reasoningModel: adapterRes.reasoningModel,
            findingsAccepted: adapterRes.findingsAccepted,
            findingsQuarantined: adapterRes.findingsQuarantined,
            retriesUsed: adapterRes.retriesUsed,
            message: adapterRes.message,
          };
          integration.selectedModel = adapterRes.selectedModel;
          traceAttempts.push(...adapterRes.trace);
          if (adapterRes.findings.length > 0) {
            serverAiFindings = adapterRes.findings;
          }
          if (adapterRes.status === 'ok' || adapterRes.status === 'partial_review') {
            nebiusRan = true;
          }
        }

        if (payload.lookupStandards === true) {
          const tavilyRes = await groundStandardsWithTavily(
            baseResult.standards.map((std) => ({ code: std.code, clauseIds: std.clauseIds })),
            {
              apiKey: tavilyApiKey,
              endpointUrl: tavilyEndpointUrl,
              durableLedger: budgetLedger,
              fetchImpl: config.fetchImpl,
            },
          );
          integration.tavily = {
            requested: true,
            status: tavilyRes.status,
            standardsChecked: tavilyRes.standardsChecked,
            standardsRetrieved: tavilyRes.standardsRetrieved,
            standardsVerified: tavilyRes.standardsVerified,
            message: tavilyRes.message,
          };
          traceAttempts.push(...tavilyRes.trace);
          if (tavilyRes.evidence.length > 0) {
            externalStandards = tavilyRes.evidence;
          }
          if (tavilyRes.standardsRetrieved > 0) {
            tavilyRan = true;
          }
        }

        if (nebiusRan && tavilyRan) {
          integration.engineMode = 'server-nebius-tavily';
        } else if (nebiusRan) {
          integration.engineMode =
            selectedProvider === 'ai_cloud'
              ? 'server-nebius-ai-cloud'
              : 'server-nebius-token-factory';
        } else if (tavilyRan) {
          integration.engineMode = 'server-tavily';
        }

        integration.providerTrace = summarizeTraceAttempts(
          traceAttempts,
          budgetLedger.snapshot(),
          new Date().toISOString(),
        );

        const finalResult = traceTender(
          {
            ...payload,
            externalAiFindings: serverAiFindings,
            externalStandards,
          },
          { integration },
        );

        sendJson(res, 200, finalResult, allowOrigin);
        return;
      }

      sendJson(
        res,
        404,
        { error: 'Not found. Available routes: GET /health, POST /tenders/trace' },
        allowOrigin,
      );
    } catch {
      sendJson(res, 500, { error: 'Internal server error.' }, allowOrigin);
    }
  });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  loadLocalEnvFile();
  const portCheck = resolveServerPort(process.env['PORT']);
  if (!portCheck.ok) {
    process.stderr.write(`AddendumTrace server failed closed: ${portCheck.error}\n`);
    process.exit(1);
  }
  const rawHost = process.env['HOST'] === undefined ? '127.0.0.1' : process.env['HOST'];
  if (!isAllowedLoopbackHost(rawHost)) {
    process.stderr.write(
      'AddendumTrace server failed closed: HOST must be a loopback address (127.0.0.1, localhost, or ::1).\n',
    );
    process.exit(1);
  }
  const host = normalizeLoopbackBindHost(rawHost);
  const displayHost = host === '::1' ? '[::1]' : host;
  const server = createAddendumTraceServer();
  server.listen(portCheck.port, host, () => {
    process.stdout.write(
      `AddendumTrace server listening at http://${displayHost}:${portCheck.port} (POST /tenders/trace, GET /health)\n`,
    );
  });
  process.on('SIGINT', () => {
    server.close(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
}
