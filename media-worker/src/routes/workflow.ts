import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseBody } from '../lib/validate.js';
import { extractionSchema } from '../schemas/extraction.js';
import { renderErrorReport } from '../services/errors-report.js';
import { MESSAGE_KEYS, type Translate } from '../services/messages.js';
import type { NotionPage } from '../services/notion-format.js';
import { parsePeople } from '../services/people.js';
import { renderReminders } from '../services/reminders.js';
import {
  applyReviewAction,
  finishReview,
  parseCallbackData,
  startReview,
} from '../services/review.js';
import { classifyUpdate, senderChatId, telegramUpdateSchema } from '../services/telegram.js';

const notionPageSchema = z.object({
  id: z.string(),
  url: z.string().optional(),
  properties: z.record(z.string(), z.record(z.string(), z.unknown()).optional()),
}) satisfies z.ZodType<NotionPage>;

const directorySchema = z.array(
  z.object({
    pageId: z.string(),
    name: z.string(),
    telegramChatId: z.string().nullable(),
  }),
);

const reviewStartSchema = z.object({
  meeting: z.object({ id: z.string(), url: z.string(), title: z.string() }),
  extraction: extractionSchema,
  costUsd: z.number().nullable(),
  promptVersion: z.string(),
});

const applySchema = z.object({
  callbackData: z.string(),
  meetingPage: notionPageSchema,
  directory: directorySchema,
});

const finishSchema = z.object({
  meetingPage: notionPageSchema,
  created: z.array(z.object({ taskKey: z.string(), id: z.string(), url: z.string() })),
  directory: directorySchema,
});

const remindersSchema = z.object({
  tasks: z.array(notionPageSchema),
  directory: directorySchema,
  today: z.iso.date(),
});

export interface WorkflowRouteDeps {
  translate: Translate;
}

/**
 * Stateless helpers for n8n. Business rules live here, under test, so that workflows
 * stay limited to wiring: fetch data, call one of these, write the result.
 */
export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRouteDeps): void {
  const t = deps.translate;

  app.post('/v1/telegram/update', async (request) => {
    const body = parseBody(
      z.object({ update: telegramUpdateSchema, allowedChatIds: z.string() }),
      request.body,
    );
    const intake = classifyUpdate(body.update, body.allowedChatIds);
    const sender = senderChatId(body.update);
    if (intake.kind === 'ignored' && sender !== null) {
      const senderHash = createHash('sha256').update(sender).digest('hex').slice(0, 12);
      request.log.warn({ senderHash }, 'ignored update from a chat outside the whitelist');
    }
    return intake;
  });

  app.post('/v1/people/parse', async (request) => {
    const body = parseBody(z.object({ results: z.array(notionPageSchema) }), request.body);
    return parsePeople(body.results);
  });

  app.post('/v1/review/start', async (request) => {
    const body = parseBody(reviewStartSchema, request.body);
    return startReview(body, t);
  });

  app.post('/v1/review/parse', async (request) => {
    const body = parseBody(z.object({ callbackData: z.string() }), request.body);
    const callback = parseCallbackData(body.callbackData);
    return callback ?? { action: null };
  });

  app.post('/v1/review/apply', async (request) => {
    const body = parseBody(applySchema, request.body);
    const callback = parseCallbackData(body.callbackData);
    if (!callback) return { kind: 'noop', toast: '' };
    return applyReviewAction(
      { callback, meetingPage: body.meetingPage, directory: body.directory },
      t,
    );
  });

  app.post('/v1/review/finish', async (request) => {
    const body = parseBody(finishSchema, request.body);
    return finishReview(body, t);
  });

  app.post('/v1/reminders/render', async (request) => {
    const body = parseBody(remindersSchema, request.body);
    return renderReminders(body.tasks, body.directory, body.today, t);
  });

  app.post('/v1/messages/render', async (request) => {
    const body = parseBody(
      z.object({
        key: z.enum(MESSAGE_KEYS),
        params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
      }),
      request.body,
    );
    return { text: t(body.key, body.params) };
  });

  app.post('/v1/errors/render', async (request) => {
    const body = parseBody(
      z.object({
        workflowName: z.string().default('unknown'),
        nodeName: z.string().default('unknown'),
        executionId: z.string().default('unknown'),
        errorMessage: z.string().default('unknown'),
      }),
      request.body,
    );
    return { text: renderErrorReport(body) };
  });
}
