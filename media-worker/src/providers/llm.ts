import type { JsonSchema } from '../schemas/extraction.js';
import type { TokenUsage } from '../services/pricing.js';

export interface LlmRequest {
  system: string;
  user: string;
  schemaName: string;
  schema: JsonSchema;
}

export interface LlmResponse {
  text: string;
  /** The model that actually answered, which differs from the requested one after a fallback. */
  model: string;
  usage: TokenUsage;
}

export interface LlmClient {
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export type LlmEffort = 'low' | 'medium' | 'high';

export const LLM_RETRY_ATTEMPTS = 4;
export const LLM_RETRY_BASE_DELAY_MS = 1000;
/** Upper bound for one structured response; hitting it means the answer is cut off. */
export const LLM_MAX_OUTPUT_TOKENS = 32_000;
