import Anthropic from '@anthropic-ai/sdk';
import { AppError } from '../lib/errors.js';
import { isRetryableStatus, withRetry } from '../lib/retry.js';
import {
  LLM_MAX_OUTPUT_TOKENS,
  LLM_RETRY_ATTEMPTS,
  LLM_RETRY_BASE_DELAY_MS,
  type LlmClient,
  type LlmEffort,
} from './llm.js';

export interface AnthropicLlmOptions {
  client: Anthropic;
  model: string;
  effort: LlmEffort;
  baseDelayMs?: number;
}

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
/** Haiku has no server-side refusal fallback, and sending the parameter would be rejected. */
const supportsServerFallback = (model: string) => !model.startsWith('claude-haiku');

function isRetryable(error: unknown): boolean {
  return error instanceof Anthropic.APIError && isRetryableStatus(error.status);
}

export function createAnthropicLlm(options: AnthropicLlmOptions): LlmClient {
  const { client, model, effort, baseDelayMs = LLM_RETRY_BASE_DELAY_MS } = options;
  const fallback = supportsServerFallback(model)
    ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const }
    : {};

  return {
    async complete({ system, user, schema }) {
      const message = await withRetry(
        // Streaming protects long requests from idle HTTP timeouts.
        () =>
          client.beta.messages
            .stream({
              model,
              max_tokens: LLM_MAX_OUTPUT_TOKENS,
              system,
              messages: [{ role: 'user', content: user }],
              output_config: { effort, format: { type: 'json_schema', schema } },
              ...fallback,
            })
            .finalMessage(),
        { maxAttempts: LLM_RETRY_ATTEMPTS, baseDelayMs, isRetryable },
      ).catch((error: unknown) => {
        const status = error instanceof Anthropic.APIError ? error.status : undefined;
        throw new AppError('LLM_FAILED', `LLM request failed (status ${status ?? 'n/a'})`, 502, {
          cause: error,
        });
      });

      if (message.stop_reason === 'refusal') {
        throw new AppError('LLM_FAILED', 'The model declined the request', 502);
      }
      if (message.stop_reason === 'max_tokens') {
        throw new AppError('LLM_FAILED', 'The model response was cut off', 502);
      }
      const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
      return {
        text: text.join(''),
        model: message.model,
        usage: {
          inputTokens:
            message.usage.input_tokens +
            (message.usage.cache_creation_input_tokens ?? 0) +
            (message.usage.cache_read_input_tokens ?? 0),
          outputTokens: message.usage.output_tokens,
        },
      };
    },
  };
}
