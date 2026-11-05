import { setTimeout as delay } from 'node:timers/promises';

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  isRetryable: (error: unknown) => boolean;
  sleep?: (ms: number) => Promise<unknown>;
  random?: () => number;
}

/** Exponential backoff with full jitter, so parallel chunks do not retry in lockstep. */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const { maxAttempts, baseDelayMs, isRetryable, sleep = delay, random = Math.random } = options;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryable(error)) throw error;
      await sleep(random() * baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

/** 429 and 5xx are transient; other client errors will fail the same way again. */
export function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) return true;
  return status === 408 || status === 429 || status >= 500;
}
