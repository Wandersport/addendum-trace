import {
  ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN,
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
  isAllowedTokenFactoryEndpoint,
} from '../src/engine/providerTrace.ts';
import type { TenderDocumentInput } from '../src/engine/types.ts';
import {
  executeOpenAiCompatibleExtraction,
  type OpenAiExtractionConfig,
  type OpenAiExtractionResult,
} from './openaiAdapterShared.ts';

export {
  DEFAULT_NEBIUS_BASE_URL,
  DEFAULT_NEBIUS_FAST_MODEL,
  DEFAULT_NEBIUS_REASONING_MODEL,
};

export interface NebiusConfig extends OpenAiExtractionConfig {}

export interface NebiusAnalysisResult extends OpenAiExtractionResult {}

export async function analyzeWithNebiusTokenFactory(
  baseline: TenderDocumentInput,
  addenda: TenderDocumentInput[],
  boqLineIds: string[],
  config: NebiusConfig = {},
): Promise<NebiusAnalysisResult> {
  return executeOpenAiCompatibleExtraction({
    adapter: 'token_factory',
    providerLabel: 'Nebius Token Factory',
    keyEnvName: 'NEBIUS_API_KEY',
    missingEndpointMessage:
      'Nebius Token Factory endpoint URL is not configured. Deterministic results remain intact.',
    invalidEndpointMessage: `Token Factory endpoint must use strict documented origin ${ALLOWED_NEBIUS_TOKEN_FACTORY_ORIGIN} with path /v1 or /v1/chat/completions and no credentials, query, or hash. Deterministic results remain intact.`,
    defaultBaseUrl: DEFAULT_NEBIUS_BASE_URL,
    defaultFastModel: DEFAULT_NEBIUS_FAST_MODEL,
    defaultReasoningModel: DEFAULT_NEBIUS_REASONING_MODEL,
    validateEndpoint: (endpointUrl) => isAllowedTokenFactoryEndpoint(endpointUrl),
    baseline,
    addenda,
    boqLineIds,
    config,
  });
}
