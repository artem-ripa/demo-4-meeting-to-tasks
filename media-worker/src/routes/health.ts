import type { FastifyInstance } from 'fastify';

export interface HealthDeps {
  isFfmpegAvailable: () => Promise<boolean>;
}

export function registerHealthRoutes(app: FastifyInstance, deps: HealthDeps): void {
  app.get('/health', async (_request, reply) => {
    const ffmpeg = await deps.isFfmpegAvailable();
    return reply.status(ffmpeg ? 200 : 503).send({ status: ffmpeg ? 'ok' : 'degraded', ffmpeg });
  });
}
