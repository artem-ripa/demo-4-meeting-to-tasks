import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mapWithConcurrency } from '../../src/lib/concurrency.js';
import { isRetryableStatus, withRetry } from '../../src/lib/retry.js';
import { withTempDir } from '../../src/lib/tempDir.js';
import { createPricing } from '../../src/services/pricing.js';

describe('withRetry', () => {
  const options = {
    maxAttempts: 3,
    baseDelayMs: 100,
    isRetryable: () => true,
    random: () => 1,
  };

  it('backs off exponentially and returns the eventual result', async () => {
    const sleep = vi.fn(async () => undefined);
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('a'))
      .mockRejectedValueOnce(new Error('b'))
      .mockResolvedValue('ok');
    await expect(withRetry(fn, { ...options, sleep })).resolves.toBe('ok');
    expect(sleep.mock.calls).toEqual([[100], [200]]);
  });

  it('gives up after maxAttempts', async () => {
    const fn = vi.fn(async () => {
      throw new Error('always');
    });
    const sleep = async () => undefined;
    await expect(withRetry(fn, { ...options, sleep })).rejects.toThrow('always');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn(async () => {
      throw new Error('fatal');
    });
    await expect(withRetry(fn, { ...options, isRetryable: () => false })).rejects.toThrow('fatal');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('isRetryableStatus', () => {
  it.each([
    [429, true],
    [408, true],
    [500, true],
    [503, true],
    [undefined, true],
    [400, false],
    [401, false],
    [404, false],
  ])('%s -> %s', (status, expected) => {
    expect(isRetryableStatus(status)).toBe(expected);
  });
});

describe('mapWithConcurrency', () => {
  it('keeps order and respects the limit', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapWithConcurrency([30, 10, 20, 5], 2, async (ms, index) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running -= 1;
      return index;
    });
    expect(result).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
  });

  it('rejects when an item fails', async () => {
    const failing = mapWithConcurrency([1], 2, async () => {
      throw new Error('boom');
    });
    await expect(failing).rejects.toThrow('boom');
  });
});

describe('withTempDir', () => {
  const base = mkdtemp(join(tmpdir(), 'worker-test-'));
  afterAll(async () => rm(await base, { recursive: true, force: true }));

  it('removes the directory after success', async () => {
    const path = await withTempDir(await base, async (directory) => directory);
    expect(existsSync(path)).toBe(false);
  });

  it('removes the directory after a failure', async () => {
    let path = '';
    const attempt = withTempDir(await base, async (directory) => {
      path = directory;
      throw new Error('boom');
    });
    await expect(attempt).rejects.toThrow('boom');
    expect(path).not.toBe('');
    expect(existsSync(path)).toBe(false);
  });
});

describe('pricing', () => {
  const pricing = createPricing({
    stt: { 'stt-a': { perMinute: 0.006 } },
    llm: { 'llm-a': { inputPerMTok: 4, outputPerMTok: 20 } },
  });

  it('prices audio per minute', () => {
    expect(pricing.sttCostUsd('stt-a', 3600)).toBeCloseTo(0.36);
  });

  it('prices tokens per million', () => {
    const cost = pricing.llmCostUsd('llm-a', { inputTokens: 1_000_000, outputTokens: 500_000 });
    expect(cost).toBeCloseTo(14);
  });

  it('returns null for unknown models instead of guessing', () => {
    expect(pricing.sttCostUsd('unknown', 60)).toBeNull();
    expect(pricing.llmCostUsd('unknown', { inputTokens: 1, outputTokens: 1 })).toBeNull();
  });
});
