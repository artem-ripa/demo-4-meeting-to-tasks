import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';

const API_KEY = 'k'.repeat(32);
let app: FastifyInstance;

function start(isFfmpegAvailable = async () => true): FastifyInstance {
  app = buildApp(
    { apiKey: API_KEY, logLevel: 'silent', maxUploadBytes: 1024, tmpDir: 'unused' },
    {
      isFfmpegAvailable,
      transcription: { transcribeFile: vi.fn() },
      extraction: { extract: vi.fn() },
    },
  );
  return app;
}

afterEach(() => app.close());

describe('GET /health', () => {
  it('reports ok without an API key when ffmpeg is present', async () => {
    const response = await start().inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', ffmpeg: true });
  });

  it('returns 503 when ffmpeg is missing', async () => {
    const response = await start(async () => false).inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(503);
  });
});

describe('authentication and error format', () => {
  it('rejects requests without the API key in the unified format', async () => {
    const response = await start().inject({ method: 'GET', url: '/v1/anything' });
    expect(response.statusCode).toBe(401);
    const body = response.json<{ code: string; requestId: string }>();
    expect(body.code).toBe('UNAUTHORIZED');
    expect(body.requestId).toEqual(expect.any(String));
  });

  it('returns a unified 404 for authenticated unknown routes', async () => {
    const response = await start().inject({
      method: 'GET',
      url: '/v1/anything',
      headers: { 'x-api-key': API_KEY },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json<{ code: string }>().code).toBe('BAD_REQUEST');
  });
});
