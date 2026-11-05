import { createReadStream } from 'node:fs';
import OpenAI from 'openai';
import { AppError } from '../lib/errors.js';
import { isRetryableStatus, withRetry } from '../lib/retry.js';
import type { Transcript } from '../schemas/transcript.js';

export interface SttRequest {
  path: string;
  durationSeconds: number;
  language?: 'uk' | 'en' | undefined;
}

export interface SttProvider {
  transcribe(request: SttRequest): Promise<Transcript>;
}

export interface OpenAiSttOptions {
  client: OpenAI;
  model: string;
  maxAttempts?: number;
  baseDelayMs?: number;
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof OpenAI.APIError)) return false;
  // Quota exhaustion is reported as 429 but does not resolve by waiting.
  if (error.code === 'insufficient_quota') return false;
  return isRetryableStatus(error.status);
}

export function createOpenAiStt(options: OpenAiSttOptions): SttProvider {
  const { client, model, maxAttempts = 4, baseDelayMs = 1000 } = options;
  return {
    async transcribe({ path, durationSeconds, language }) {
      try {
        const response = await withRetry(
          () =>
            client.audio.transcriptions.create({
              // A new stream per attempt: a consumed one cannot be sent again.
              file: createReadStream(path),
              model,
              response_format: 'verbose_json',
              timestamp_granularities: ['segment'],
              ...(language ? { language } : {}),
            }),
          { maxAttempts, baseDelayMs, isRetryable },
        );
        return {
          text: response.text,
          language: response.language ?? null,
          durationSeconds: response.duration ?? durationSeconds,
          segments: (response.segments ?? []).map(({ start, end, text }) => ({ start, end, text })),
        };
      } catch (error) {
        const status = error instanceof OpenAI.APIError ? error.status : undefined;
        throw new AppError('STT_FAILED', `Speech-to-text failed (status ${status ?? 'n/a'})`, 502, {
          cause: error,
        });
      }
    },
  };
}
