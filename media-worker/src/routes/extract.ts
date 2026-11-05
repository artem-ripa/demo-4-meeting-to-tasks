import type { FastifyInstance } from 'fastify';
import { AppError } from '../lib/errors.js';
import { extractRequestSchema } from '../schemas/extraction.js';
import type { ExtractionService } from '../services/extraction.js';

export interface ExtractRouteDeps {
  extraction: ExtractionService;
}

export function registerExtractRoutes(app: FastifyInstance, deps: ExtractRouteDeps): void {
  app.post('/v1/extract', async (request) => {
    const parsed = extractRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      // Field paths only: zod messages may echo values from the transcript.
      const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
      throw new AppError('BAD_REQUEST', `Invalid fields: ${fields}`, 400);
    }

    const startedAt = Date.now();
    const result = await deps.extraction.extract(parsed.data);
    const { actionItems } = result.extraction;
    request.log.info(
      {
        transcriptLength: parsed.data.transcript.text.length,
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
