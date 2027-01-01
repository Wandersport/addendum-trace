import {
  DEFAULT_NEBIUS_AI_CLOUD_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  isAllowedNebiusAiCloudEndpoint,
  parseAiCloudAllowedOrigins,
} from '../src/engine/providerTrace.ts';
import type { TenderDocumentInput } from '../src/engine/types.ts';
import {
  executeOpenAiCompatibleExtraction,
  type OpenAiExtractionConfig,
  type OpenAiExtractionResult,
} from './openaiAdapterShared.ts';

export { DEFAULT_NEBIUS_AI_CLOUD_BASE_URL };

export interface NebiusAiCloudConfig extends OpenAiExtractionConfig {
  allowedOrigins?: readonly string[] | string;
}

export interface NebiusAiCloudAnalysisResult extends OpenAiExtractionResult {}

export async function analyzeWithNebiusAiCloud(
  baseline: TenderDocumentInput,
  addenda: TenderDocumentInput[],
  boqLineIds: string[],
  config: NebiusAiCloudConfig = {},
): Promise<NebiusAiCloudAnalysisResult> {
  const parsedOrigins = Array.isArray(config.allowedOrigins)
    ? parseAiCloudAllowedOrigins(config.allowedOrigins.join(','))
    : parseAiCloudAllowedOrigins(config.allowedOrigins);

  const allowlist = parsedOrigins.valid ? parsedOrigins.origins : [];

  return executeOpenAiCompatibleExtraction({
    adapter: 'ai_cloud',
    providerLabel: 'Nebius AI Cloud',
    keyEnvName: 'NEBIUS_AI_CLOUD_API_KEY',
    missingEndpointMessage:
      'NEBIUS_AI_CLOUD_BASE_URL is not configured on the local server. No endpoint URL is assumed or invented; set the documented Nebius AI Cloud OpenAI-compatible URL and matching NEBIUS_AI_CLOUD_ALLOWED_ORIGINS in local .env.',
    invalidEndpointMessage: parsedOrigins.valid
      ? allowlist.length === 0
        ? 'NEBIUS_AI_CLOUD_ALLOWED_ORIGINS is empty. Configure the exact documented HTTPS *.nebius.com or *.nebius.ai origin (excluding api.tokenfactory.nebius.com) in local .env to enable Nebius AI Cloud.'
        : 'Nebius AI Cloud endpoint must match NEBIUS_AI_CLOUD_ALLOWED_ORIGINS exactly on HTTPS *.nebius.com or *.nebius.ai (excluding api.tokenfactory.nebius.com), path /v1 or /v1/chat/completions, with no credentials, query, or hash.'
      : `Invalid NEBIUS_AI_CLOUD_ALLOWED_ORIGINS configuration (${parsedOrigins.errors.join(' ')}). Failing closed.`,
    defaultBaseUrl: DEFAULT_NEBIUS_AI_CLOUD_BASE_URL,
    defaultFastModel: DEFAULT_NEBIUS_FAST_MODEL,
    defaultReasoningModel: DEFAULT_NEBIUS_REASONING_MODEL,
    validateEndpoint: (endpointUrl) =>
      parsedOrigins.valid && isAllowedNebiusAiCloudEndpoint(endpointUrl, allowlist),
    baseline,
    addenda,
    boqLineIds,
    config,
  });
}
