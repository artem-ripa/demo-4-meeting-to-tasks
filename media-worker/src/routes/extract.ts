import type { FastifyInstance } from 'fastify';
import { parseBody } from '../lib/validate.js';
import { extractRequestSchema } from '../schemas/extraction.js';
import type { ExtractionService } from '../services/extraction.js';

export interface ExtractRouteDeps {
  extraction: ExtractionService;
}

export function registerExtractRoutes(app: FastifyInstance, deps: ExtractRouteDeps): void {
  app.post('/v1/extract', async (request) => {
    const body = parseBody(extractRequestSchema, request.body);
    const startedAt = Date.now();
    const result = await deps.extraction.extract(body);
    const { actionItems } = result.extraction;
    request.log.info(
      {
        transcriptLength: body.transcript.text.length,
        parts: result.parts,
        actionItemCount: actionItems.length,
        needsReviewCount: actionItems.filter((item) => item.needsReview).length,
        model: result.model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        elapsedMs: Date.now() - startedAt,
      },
      'extraction finished',
    );
    return { ...result, requestId: request.id };
  });
}
