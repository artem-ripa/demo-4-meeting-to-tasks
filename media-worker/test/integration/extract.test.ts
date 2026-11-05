import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { AppError } from '../../src/lib/errors.js';
import type { ExtractionResult, ExtractionService } from '../../src/services/extraction.js';

const API_KEY = 'k'.repeat(32);
let app: FastifyInstance;

const result: ExtractionResult = {
  extraction: { summary: 's', decisions: [], actionItems: [], openQuestions: [], risks: [] },
  promptVersion: 'extract.v1',
  model: 'test',
  usage: { inputTokens: 1, outputTokens: 2 },
  costUsd: 0.5,
  parts: 1,
};

function post(extract: ExtractionService['extract'], payload: unknown) {
  app = buildApp(
    { apiKey: API_KEY, logLevel: 'silent', maxUploadBytes: 1024, tmpDir: 'unused' },
    {
      isFfmpegAvailable: async () => true,
      transcription: { transcribeFile: vi.fn() },
      extraction: { extract },
    },
  );
  return app.inject({
    method: 'POST',
    url: '/v1/extract',
    headers: { 'x-api-key': API_KEY },
    payload: payload as object,
  });
}

const valid = {
  transcript: { text: 'Hello', segments: [{ start: 0, end: 1, text: 'Hello' }] },
  meeting: { title: 'Weekly', date: '2026-11-05T10:00:00+02:00' },
  participants: [{ name: 'Taras Bondar', aliases: ['Тарас'] }],
};

afterEach(() => app.close());

describe('POST /v1/extract', () => {
  it('returns the result with the prompt version, cost and request id', async () => {
    const extract = vi.fn(async () => result);
    const response = await post(extract, valid);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      promptVersion: 'extract.v1',
      costUsd: 0.5,
      requestId: expect.any(String),
    });
    expect(extract).toHaveBeenCalledOnce();
  });

  it('accepts a date-only meeting and defaults for optional fields', async () => {
    const extract = vi.fn(async () => result);
    const response = await post(extract, {
      transcript: { text: 'Hello', segments: [] },
      meeting: { date: '2026-11-05' },
    });
    expect(response.statusCode).toBe(200);
    expect(extract).toHaveBeenCalledWith(
      expect.objectContaining({
        participants: [],
        meeting: { title: '', date: '2026-11-05' },
      }),
    );
  });

  it('names invalid fields without echoing their values', async () => {
    const response = await post(vi.fn(), {
      ...valid,
      meeting: { title: 'x', date: 'confidential-value' },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json<{ code: string; message: string }>();
    expect(body.code).toBe('BAD_REQUEST');
    expect(body.message).toContain('meeting.date');
    expect(body.message).not.toContain('confidential-value');
  });

  it('passes controlled service errors through in the unified format', async () => {
    const extract = vi.fn(async () => {
      throw new AppError('EXTRACTION_INVALID', 'no valid structure', 502);
    });
    const response = await post(extract, valid);
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      code: 'EXTRACTION_INVALID',
      message: 'no valid structure',
      requestId: expect.any(String),
    });
  });

  it('hides unexpected errors behind a generic message', async () => {
    const extract = vi.fn(async () => {
      throw new Error('transcript fragment that must not leak');
    });
    const response = await post(extract, valid);
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('must not leak');
  });
});
