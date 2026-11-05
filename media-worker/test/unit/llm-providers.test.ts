import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { createAnthropicLlm } from '../../src/providers/anthropic.js';
import type { LlmRequest } from '../../src/providers/llm.js';
import { createOpenAiLlm } from '../../src/providers/openai.js';
import { llmExtractionJsonSchema } from '../../src/schemas/extraction.js';

const request: LlmRequest = {
  system: 'system prompt',
  user: 'user message',
  schemaName: 'meeting_extraction',
  schema: llmExtractionJsonSchema(),
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function sseResponse(events: Record<string, unknown>[]) {
  const body = events
    .map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function anthropicStream(text: string, stopReason = 'end_turn', model = 'claude-opus-5-5') {
  return sseResponse([
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 11, output_tokens: 1 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 22 },
    },
    { type: 'message_stop' },
  ]);
}

function anthropic(fetchMock: typeof fetch, model = 'claude-opus-5-5') {
  const client = new Anthropic({ apiKey: 'test', fetch: fetchMock, maxRetries: 0 });
  return createAnthropicLlm({ client, model, effort: 'high', baseDelayMs: 1 });
}

function sentBody(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>, call = 0) {
  return JSON.parse(String(fetchMock.mock.calls[call]?.[1]?.body)) as Record<string, unknown>;
}

describe('Anthropic LLM client', () => {
  it('requests structured output with effort and refusal fallbacks, and reads usage', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => anthropicStream('{"ok":true}'));
    const result = await anthropic(fetchMock).complete(request);
    expect(result).toEqual({
      text: '{"ok":true}',
      model: 'claude-opus-5-5',
      usage: { inputTokens: 11, outputTokens: 22 },
    });
    const body = sentBody(fetchMock);
    expect(body.output_config).toMatchObject({
      effort: 'high',
      format: { type: 'json_schema' },
    });
    expect(body.fallbacks).toBe('default');
    expect(body.system).toBe('system prompt');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('tool_choice');
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
  });

  it('omits fallbacks for Haiku, which does not support them', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => anthropicStream('{}'));
    await anthropic(fetchMock, 'claude-haiku-5-5').complete(request);
    expect(sentBody(fetchMock)).not.toHaveProperty('fallbacks');
  });

  it('retries overload errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(529, { error: { type: 'overloaded_error' } }))
      .mockResolvedValueOnce(anthropicStream('{}'));
    await expect(anthropic(fetchMock).complete(request)).resolves.toMatchObject({ text: '{}' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a bad request and hides the provider message', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(400, { error: { type: 'invalid_request_error', message: 'secret detail' } }),
    );
    const attempt = anthropic(fetchMock).complete(request);
    await expect(attempt).rejects.toMatchObject({ code: 'LLM_FAILED', statusCode: 502 });
    await expect(attempt).rejects.not.toThrow(/secret detail/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('turns a refusal into a controlled error', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => anthropicStream('', 'refusal'));
    await expect(anthropic(fetchMock).complete(request)).rejects.toThrow(/declined/);
  });

  it('turns a truncated response into a controlled error', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => anthropicStream('{"a"', 'max_tokens'));
    await expect(anthropic(fetchMock).complete(request)).rejects.toThrow(/cut off/);
  });
});

function openAiResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 'resp_1',
    object: 'response',
    model: 'gpt-6.1-sol',
    status: 'completed',
    usage: { input_tokens: 5, output_tokens: 6 },
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: '{"ok":true}', annotations: [] }],
      },
    ],
    ...overrides,
  };
}

function openai(fetchMock: typeof fetch) {
  const client = new OpenAI({ apiKey: 'test', fetch: fetchMock, maxRetries: 0 });
  return createOpenAiLlm({ client, model: 'gpt-6.1-sol', effort: 'medium', baseDelayMs: 1 });
}

describe('OpenAI LLM client', () => {
  it('requests strict JSON schema output and reads usage', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(200, openAiResponse()));
    const result = await openai(fetchMock).complete(request);
    expect(result).toEqual({
      text: '{"ok":true}',
      model: 'gpt-6.1-sol',
      usage: { inputTokens: 5, outputTokens: 6 },
    });
    const body = sentBody(fetchMock);
    expect(body.instructions).toBe('system prompt');
    expect(body.text).toMatchObject({
      format: { type: 'json_schema', name: 'meeting_extraction', strict: true },
    });
  });

  it('retries 500 errors', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(500, { error: { message: 'oops' } }))
      .mockResolvedValueOnce(jsonResponse(200, openAiResponse()));
    await expect(openai(fetchMock).complete(request)).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry exhausted quota', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(429, { error: { code: 'insufficient_quota', message: 'quota' } }),
    );
    await expect(openai(fetchMock).complete(request)).rejects.toMatchObject({ code: 'LLM_FAILED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('turns a refusal into a controlled error', async () => {
    const refusal = openAiResponse({
      output: [
        { type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'no' }] },
      ],
    });
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(200, refusal));
    await expect(openai(fetchMock).complete(request)).rejects.toThrow(/declined/);
  });

  it('turns an incomplete response into a controlled error', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, openAiResponse({ status: 'incomplete' })),
    );
    await expect(openai(fetchMock).complete(request)).rejects.toThrow(/cut off/);
  });
});
