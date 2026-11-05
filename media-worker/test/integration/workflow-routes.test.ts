import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';

const API_KEY = 'k'.repeat(32);
const ID = '123456781234123412341234567890ab';
let app: FastifyInstance;

beforeAll(() => {
  app = buildApp(
    {
      apiKey: API_KEY,
      logLevel: 'silent',
      maxUploadBytes: 1024,
      tmpDir: 'unused',
      language: 'en',
    },
    {
      isFfmpegAvailable: async () => true,
      transcription: { transcribeFile: vi.fn() },
      extraction: { extract: vi.fn() },
    },
  );
});
afterAll(() => app.close());

const post = (url: string, payload: object) =>
  app.inject({ method: 'POST', url, payload, headers: { 'x-api-key': API_KEY } });

const page = (status: string, items: object[] = []) => ({
  id: ID,
  url: 'https://notion.example/m',
  properties: {
    Title: { title: [{ plain_text: 'Weekly' }] },
    Summary: { rich_text: [{ plain_text: 'Summary' }] },
    Status: { select: { name: status } },
    'Draft JSON': { rich_text: [{ plain_text: JSON.stringify({ version: 1, items }) }] },
  },
});

const draftItem = {
  title: 'Ship',
  description: 'd',
  owner: null,
  ownerConfidence: 0,
  dueDate: null,
  priority: 'low',
  sourceQuote: 'q',
  timestamp: null,
  needsReview: false,
  reviewReasons: [],
  selected: true,
};

describe('workflow helper routes', () => {
  it('require the API key', async () => {
    const response = await app.inject({ method: 'POST', url: '/v1/review/parse', payload: {} });
    expect(response.statusCode).toBe(401);
  });

  it('validate input and report only field names', async () => {
    const response = await post('/v1/reminders/render', {
      tasks: [],
      directory: [],
      today: 'secret',
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('today');
    expect(response.body).not.toContain('secret');
  });

  it('classify Telegram updates', async () => {
    const response = await post('/v1/telegram/update', {
      update: { message: { date: 1, chat: { id: 5 }, voice: { file_id: 'f' } } },
      allowedChatIds: '5',
    });
    expect(response.json()).toMatchObject({ kind: 'file', fileId: 'f' });
  });

  it('ignore and log senders outside the whitelist', async () => {
    const response = await post('/v1/telegram/update', {
      update: { message: { date: 1, chat: { id: 9 } } },
      allowedChatIds: '5',
    });
    expect(response.json()).toEqual({ kind: 'ignored' });
  });

  it('parse people', async () => {
    const response = await post('/v1/people/parse', {
      results: [{ id: 'p', properties: { Name: { title: [{ plain_text: 'Mark' }] } } }],
    });
    expect(response.json()).toMatchObject({ participants: [{ name: 'Mark' }] });
  });

  it('start a review', async () => {
    const response = await post('/v1/review/start', {
      meeting: { id: ID, url: 'u', title: 'Weekly' },
      extraction: {
        summary: 'Summary',
        decisions: [],
        openQuestions: [],
        risks: [],
        actionItems: [],
      },
      costUsd: null,
      promptVersion: 'extract.v1',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ review: { text: string } }>().review.text).toContain('No tasks found');
  });

  it('parse callback data, with null for anything unknown', async () => {
    const valid = await post('/v1/review/parse', { callbackData: `rv:all:${ID}` });
    expect(valid.json()).toEqual({ action: 'all', meetingId: ID, index: null });
    const invalid = await post('/v1/review/parse', { callbackData: 'other' });
    expect(invalid.json()).toEqual({ action: null });
  });

  it('apply a button press, and treat unparseable data as a no-op', async () => {
    const applied = await post('/v1/review/apply', {
      callbackData: `rv:all:${ID}`,
      meetingPage: page('Pending review', [draftItem]),
      directory: [],
    });
    expect(applied.json()).toMatchObject({ kind: 'confirm', tasks: [{ taskKey: `${ID}:0` }] });

    const unknown = await post('/v1/review/apply', {
      callbackData: 'other',
      meetingPage: page('Pending review'),
      directory: [],
    });
    expect(unknown.json()).toEqual({ kind: 'noop', toast: '' });
  });

  it('finish a review', async () => {
    const response = await post('/v1/review/finish', {
      meetingPage: page('Pending review', [draftItem]),
      created: [{ taskKey: `${ID}:0`, id: 't', url: 'https://notion.example/t' }],
      directory: [],
    });
    expect(response.json()).toMatchObject({
      meetingProperties: { Status: { select: { name: 'Done' } } },
      ownerNotifications: [],
    });
  });

  it('render reminders', async () => {
    const response = await post('/v1/reminders/render', {
      tasks: [],
      directory: [],
      today: '2026-11-05',
    });
    expect(response.json()).toEqual({ personal: [], digest: null, taskCount: 0 });
  });

  it('render catalog messages in the configured language', async () => {
    const response = await post('/v1/messages/render', {
      key: 'processing',
      params: { title: 'Weekly' },
    });
    expect(response.json<{ text: string }>().text).toContain('Weekly');
    const unknown = await post('/v1/messages/render', { key: 'nope' });
    expect(unknown.statusCode).toBe(400);
  });

  it('render the admin alert with secrets removed', async () => {
    const response = await post('/v1/errors/render', {
      workflowName: 'process-meeting',
      nodeName: 'Transcribe',
      executionId: '1',
      errorMessage: 'failed for user@example.com',
    });
    const { text } = response.json<{ text: string }>();
    expect(text).toContain('process-meeting');
    expect(text).not.toContain('user@example.com');
  });
});
