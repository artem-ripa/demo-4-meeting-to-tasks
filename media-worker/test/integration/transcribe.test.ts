import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { runProcess } from '../../src/lib/process.js';
import type { SttProvider, SttRequest } from '../../src/providers/stt.js';
import { createFfmpegTools } from '../../src/services/media.js';
import { createPricing } from '../../src/services/pricing.js';
import { createTranscriptionService } from '../../src/services/transcription.js';

const API_KEY = 'k'.repeat(32);
const media = createFfmpegTools();
const pricing = createPricing({ stt: { 'whisper-1': { perMinute: 0.006 } }, llm: {} });

let fixtures: string;
let tmpDir: string;
let toneWithPause: Buffer;
let app: FastifyInstance | undefined;

interface RecordedCall extends SttRequest {
  bytes: number;
}

function recordingStt(calls: RecordedCall[]): SttProvider {
  return {
    async transcribe(request) {
      calls.push({ ...request, bytes: (await stat(request.path)).size });
      return {
        text: `part${calls.length}`,
        language: 'uk',
        durationSeconds: request.durationSeconds,
        segments: [{ start: 1, end: 2, text: `part${calls.length}` }],
      };
    },
  };
}

function start(stt: SttProvider, chunkMaxBytes: number, maxUploadBytes = 10 * 1024 * 1024) {
  const transcription = createTranscriptionService({
    media,
    stt,
    pricing,
    config: { sttModel: 'whisper-1', chunkMaxBytes, concurrency: 2 },
  });
  app = buildApp(
    { apiKey: API_KEY, logLevel: 'silent', maxUploadBytes, tmpDir },
    { isFfmpegAvailable: async () => true, transcription, extraction: { extract: vi.fn() } },
  );
  return app;
}

function multipartBody(file: Buffer, mimeType: string) {
  const boundary = 'test-boundary';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="../../evil.wav"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, file, tail]),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-api-key': API_KEY,
    },
  };
}

const post = (instance: FastifyInstance, file: Buffer, mimeType = 'audio/wav') =>
  instance.inject({ method: 'POST', url: '/v1/transcribe', ...multipartBody(file, mimeType) });

beforeAll(async () => {
  fixtures = await mkdtemp(join(tmpdir(), 'transcribe-fixtures-'));
  tmpDir = join(fixtures, 'jobs');
  const path = join(fixtures, 'tone.wav');
  // 20 s of tone, 2 s of silence, 20 s of tone.
  const result = await runProcess('ffmpeg', [
    '-nostdin',
    '-y',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(between(t,20,22),0,0.5*sin(2*PI*440*t))':d=42:s=16000",
    path,
  ]);
  expect(result.exitCode).toBe(0);
  toneWithPause = await readFile(path);
}, 60_000);

afterAll(() => rm(fixtures, { recursive: true, force: true }));
beforeEach(async () => {
  await app?.close();
  app = undefined;
});

describe('POST /v1/transcribe', () => {
  it('normalizes a short file and sends it as one chunk', async () => {
    const calls: RecordedCall[] = [];
    const response = await post(start(recordingStt(calls), 20 * 1024 * 1024), toneWithPause);
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      chunkCount: number;
      audioMinutes: number;
      costUsd: number;
      requestId: string;
      transcript: { text: string };
    }>();
    expect(body.chunkCount).toBe(1);
    expect(calls).toHaveLength(1);
    expect(body.audioMinutes).toBeCloseTo(0.7, 1);
    expect(body.costUsd).toBeCloseTo(0.0042, 3);
    expect(body.requestId).toEqual(expect.any(String));
    expect(body.transcript.text).toBe('part1');
  }, 60_000);

  it('splits at the pause, stays under the limit and shifts timestamps', async () => {
    const calls: RecordedCall[] = [];
    // 42 s at 32 kbit/s is about 168 kB: this limit allows about 22 s, just past the pause.
    const limit = 92 * 1024;
    const response = await post(start(recordingStt(calls), limit), toneWithPause);
    expect(response.statusCode).toBe(200);
    const body = response.json<{
      chunkCount: number;
      transcript: { segments: { start: number }[] };
    }>();
    expect(body.chunkCount).toBe(2);
    for (const call of calls) expect(call.bytes).toBeLessThanOrEqual(limit);
    const [first, second] = body.transcript.segments;
    expect(first?.start).toBe(1);
    // The cut lands inside the 20-22 s pause, so the second chunk is offset by about 21 s.
    expect(second?.start).toBeGreaterThan(21);
    expect(second?.start).toBeLessThan(23);
  }, 60_000);

  it('leaves no temporary files behind, including after a provider failure', async () => {
    const failing: SttProvider = {
      transcribe: async () => {
        throw new Error('provider down');
      },
    };
    const response = await post(start(failing, 20 * 1024 * 1024), toneWithPause);
    expect(response.statusCode).toBe(500);
    expect(existsSync(tmpDir)).toBe(true);
    expect(await readdir(tmpDir)).toEqual([]);
  }, 60_000);

  it('rejects non-media MIME types with 415', async () => {
    const response = await post(start(recordingStt([]), 1024), Buffer.from('x'), 'text/plain');
    expect(response.statusCode).toBe(415);
    expect(response.json<{ code: string }>().code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects content that is not really media with 422', async () => {
    const response = await post(start(recordingStt([]), 1024), Buffer.from('not audio at all'));
    expect(response.statusCode).toBe(422);
    expect(response.json<{ code: string }>().code).toBe('MEDIA_PROCESSING_FAILED');
  });

  it('enforces the upload size limit with 413', async () => {
    const response = await post(start(recordingStt([]), 1024, 16), toneWithPause);
    expect(response.statusCode).toBe(413);
    expect(response.json<{ code: string }>().code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects non-multipart requests with 400', async () => {
    const response = await start(recordingStt([]), 1024).inject({
      method: 'POST',
      url: '/v1/transcribe',
      headers: { 'x-api-key': API_KEY, 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(response.statusCode).toBe(400);
  });

  it('requires the API key', async () => {
    const response = await start(recordingStt([]), 1024).inject({
      method: 'POST',
      url: '/v1/transcribe',
    });
    expect(response.statusCode).toBe(401);
  });
});
