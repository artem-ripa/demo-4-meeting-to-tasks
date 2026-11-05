import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { AppError, type ErrorResponse } from './lib/errors.js';
import { loggerOptions } from './lib/logger.js';
import { registerExtractRoutes } from './routes/extract.js';
import { registerHealthRoutes, type HealthDeps } from './routes/health.js';
import { registerTranscribeRoutes } from './routes/transcribe.js';
import { registerWorkflowRoutes } from './routes/workflow.js';
import type { ExtractionService } from './services/extraction.js';
import { createTranslator, type Language } from './services/messages.js';
import type { TranscriptionService } from './services/transcription.js';

export interface AppOptions {
  apiKey: string;
  logLevel: string;
  maxUploadBytes: number;
  tmpDir: string;
  language?: Language;
}

export interface AppDeps extends HealthDeps {
  transcription: TranscriptionService;
  extraction: ExtractionService;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function isValidApiKey(received: unknown, expected: string): boolean {
  return typeof received === 'string' && timingSafeEqual(digest(received), digest(expected));
}

function toErrorResponse(error: FastifyError | AppError, requestId: string) {
  if (error instanceof AppError) {
    const body: ErrorResponse = { code: error.code, message: error.message, requestId };
    return { status: error.statusCode, body };
  }
  if (error.code === 'FST_REQ_FILE_TOO_LARGE' || error.statusCode === 413) {
    const body: ErrorResponse = {
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Upload exceeds the configured size limit',
      requestId,
    };
    return { status: 413, body };
  }
  if (error.statusCode !== undefined && error.statusCode < 500) {
    const body: ErrorResponse = {
      code: 'BAD_REQUEST',
      message: 'Malformed request',
      requestId,
    };
    return { status: error.statusCode, body };
  }
  const body: ErrorResponse = {
    code: 'INTERNAL_ERROR',
    message: 'Unexpected server error',
    requestId,
  };
  return { status: 500, body };
}

export function buildApp(options: AppOptions, deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: loggerOptions(options.logLevel),
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 20 * 1024 * 1024,
  });

  app.addHook('onRequest', async (request) => {
    if (request.url === '/health') return;
    if (!isValidApiKey(request.headers['x-api-key'], options.apiKey)) {
      throw new AppError('UNAUTHORIZED', 'Missing or invalid API key', 401);
    }
  });

  app.setErrorHandler<FastifyError | AppError>((error, request, reply) => {
    const { status, body } = toErrorResponse(error, request.id);
    // Only the error type and code: provider messages can quote the transcript.
    const details = { errorName: error.name, errorCode: error.code, status };
    if (status >= 500) request.log.error(details, 'request failed');
    else request.log.warn(details, 'request rejected');
    return reply.status(status).send(body);
  });

  app.setNotFoundHandler((request, reply) => {
    const body: ErrorResponse = {
      code: 'BAD_REQUEST',
      message: 'Route not found',
      requestId: request.id,
    };
    return reply.status(404).send(body);
  });

  registerHealthRoutes(app, deps);
  registerTranscribeRoutes(app, {
    transcription: deps.transcription,
    tmpDir: options.tmpDir,
    maxUploadBytes: options.maxUploadBytes,
  });
  registerExtractRoutes(app, { extraction: deps.extraction });
  registerWorkflowRoutes(app, { translate: createTranslator(options.language ?? 'uk') });
  return app;
}
