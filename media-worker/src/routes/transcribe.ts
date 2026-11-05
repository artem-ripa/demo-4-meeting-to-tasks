import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../lib/errors.js';
import { withTempDir } from '../lib/tempDir.js';
import type { TranscriptionService } from '../services/transcription.js';

export interface TranscribeRouteDeps {
  transcription: TranscriptionService;
  tmpDir: string;
  maxUploadBytes: number;
}

// Drive and generic HTTP clients often send octet-stream; ffprobe has the final say on content.
const ACCEPTED_MIME = /^(audio\/|video\/|application\/ogg$|application\/octet-stream$)/;

export function registerTranscribeRoutes(app: FastifyInstance, deps: TranscribeRouteDeps): void {
  app.register(multipart, { limits: { fileSize: deps.maxUploadBytes, files: 1 } });

  app.post('/v1/transcribe', async (request) => {
    if (!request.isMultipart()) {
      throw new AppError('BAD_REQUEST', 'Expected multipart/form-data with a file field', 400);
    }
    const upload = await request.file();
    if (!upload) throw new AppError('BAD_REQUEST', 'Missing file field', 400);
    if (!ACCEPTED_MIME.test(upload.mimetype)) {
      upload.file.resume();
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Expected an audio or video file', 415);
    }

    return withTempDir(deps.tmpDir, async (workDir) => {
      // A fixed name: the client-supplied filename never touches the filesystem.
      const inputPath = join(workDir, 'input');
      await pipeline(upload.file, createWriteStream(inputPath));
      if (upload.file.truncated) {
        throw new AppError('PAYLOAD_TOO_LARGE', 'Upload exceeds the configured size limit', 413);
      }

      const startedAt = Date.now();
      const result = await deps.transcription.transcribeFile(inputPath, workDir);
      request.log.info(
        {
          audioMinutes: result.audioMinutes,
          chunkCount: result.chunkCount,
          segmentCount: result.transcript.segments.length,
          transcriptLength: result.transcript.text.length,
          elapsedMs: Date.now() - startedAt,
        },
        'transcription finished',
      );
      return { ...result, requestId: request.id };
    });
  });
}
