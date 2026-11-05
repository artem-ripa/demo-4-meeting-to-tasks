import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import OpenAI from 'openai';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createOpenAiStt } from '../../src/providers/stt.js';

let directory: string;
let audioPath: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'stt-test-'));
  audioPath = join(directory, 'audio.mp3');
  await writeFile(audioPath, 'fake-audio');
});
afterAll(() => rm(directory, { recursive: true, force: true }));

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const success = () =>
  jsonResponse(200, {
    text: 'hello',
    language: 'english',
    duration: 3,
    segments: [{ id: 0, start: 0.5, end: 2, text: 'hello', tokens: [], seek: 0 }],
  });

function provider(fetchMock: typeof fetch) {
  const client = new OpenAI({ apiKey: 'test', fetch: fetchMock, maxRetries: 0 });
  return createOpenAiStt({ client, model: 'whisper-1', baseDelayMs: 1 });
}

describe('OpenAI STT provider', () => {
  it('maps the verbose response and requests segment timestamps', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => success());
    const result = await provider(fetchMock).transcribe({
      path: audioPath,
      durationSeconds: 3,
      language: 'uk',
    });
    expect(result).toEqual({
      text: 'hello',
      language: 'english',
      durationSeconds: 3,
      segments: [{ start: 0.5, end: 2, text: 'hello' }],
    });
    const [url, init] = fetchMock.mock.calls[0] as Parameters<typeof fetch>;
    const form = await new Request(url, { ...init, duplex: 'half' } as RequestInit).formData();
    expect(form.get('response_format')).toBe('verbose_json');
    expect(form.get('timestamp_granularities[]')).toBe('segment');
    expect(form.get('language')).toBe('uk');
  });

  it('retries 429 with a fresh file stream', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(429, { error: { message: 'slow down' } }))
      .mockResolvedValueOnce(success());
    const result = await provider(fetchMock).transcribe({ path: audioPath, durationSeconds: 3 });
    expect(result.text).toBe('hello');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry exhausted quota and hides provider messages', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(429, { error: { code: 'insufficient_quota', message: 'secret detail' } }),
    );
    const attempt = provider(fetchMock).transcribe({ path: audioPath, durationSeconds: 3 });
    await expect(attempt).rejects.toMatchObject({ code: 'STT_FAILED', statusCode: 502 });
    await expect(attempt).rejects.not.toThrow(/secret detail/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry client errors', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(400, { error: { message: 'bad' } }),
    );
    await expect(
      provider(fetchMock).transcribe({ path: audioPath, durationSeconds: 3 }),
    ).rejects.toMatchObject({ code: 'STT_FAILED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
