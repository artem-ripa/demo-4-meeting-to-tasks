import OpenAI from 'openai';
import { AppError } from '../lib/errors.js';
import { isRetryableStatus, withRetry } from '../lib/retry.js';
import {
  LLM_MAX_OUTPUT_TOKENS,
  LLM_RETRY_ATTEMPTS,
  LLM_RETRY_BASE_DELAY_MS,
  type LlmClient,
  type LlmEffort,
} from './llm.js';

export interface OpenAiLlmOptions {
  client: OpenAI;
  model: string;
  effort: LlmEffort;
  baseDelayMs?: number;
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError)) return false;
  if (error.code === 'insufficient_quota') return false;
  return isRetryableStatus(error.status);
}

export function createOpenAiLlm(options: OpenAiLlmOptions): LlmClient {
  const { client, model, effort, baseDelayMs = LLM_RETRY_BASE_DELAY_MS } = options;

  return {
    async complete({ system, user, schema, schemaName }) {
      const response = await withRetry(
        () =>
          client.responses.create({
            model,
            instructions: system,
            input: user,
            max_output_tokens: LLM_MAX_OUTPUT_TOKENS,
            reasoning: { effort },
            text: { format: { type: 'json_schema', name: schemaName, schema, strict: true } },
          }),
        { maxAttempts: LLM_RETRY_ATTEMPTS, baseDelayMs, isRetryable },
      ).catch((error: unknown) => {
        const status = error instanceof OpenAI.APIError ? error.status : undefined;
        throw new AppError('LLM_FAILED', `LLM request failed (status ${status ?? 'n/a'})`, 502, {
          cause: error,
        });
      });

      if (response.status === 'incomplete') {
        throw new AppError('LLM_FAILED', 'The model response was cut off', 502);
      }
      const parts = response.output.flatMap((item) =>
        item.type === 'message' ? item.content : [],
      );
      if (parts.some((part) => part.type === 'refusal')) {
        throw new AppError('LLM_FAILED', 'The model declined the request', 502);
      }
      return {
        text: response.output_text,
        model: response.model,
        usage: {
          inputTokens: response.usage?.input_tokens ?? 0,
          outputTokens: response.usage?.output_tokens ?? 0,
        },
      };
    },
  };
}
