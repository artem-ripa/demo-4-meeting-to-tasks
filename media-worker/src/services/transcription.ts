import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { mapWithConcurrency } from '../lib/concurrency.js';
import type { SttProvider } from '../providers/stt.js';
import type { Transcript } from '../schemas/transcript.js';
import { maxChunkSeconds, mergeTranscripts, planChunks, type ChunkRange } from './chunking.js';
import type { MediaTools } from './media.js';
import type { Pricing } from './pricing.js';

export interface TranscriptionConfig {
  sttModel: string;
  chunkMaxBytes: number;
  concurrency: number;
  languageHint?: 'uk' | 'en' | undefined;
}

export interface TranscriptionResult {
  transcript: Transcript;
  model: string;
  chunkCount: number;
  audioMinutes: number;
  costUsd: number | null;
}

export interface TranscriptionService {
  /** `workDir` belongs to the caller, who is responsible for removing it. */
  transcribeFile(inputPath: string, workDir: string): Promise<TranscriptionResult>;
}

interface Deps {
  media: MediaTools;
  stt: SttProvider;
  pricing: Pricing;
  config: TranscriptionConfig;
}

async function planForFile(media: MediaTools, path: string, chunkMaxBytes: number) {
  const durationSeconds = await media.probeDurationSeconds(path);
  const { size } = await stat(path);
  if (size <= chunkMaxBytes) {
    return { durationSeconds, chunks: [{ start: 0, duration: durationSeconds }] };
  }
  const silences = await media.detectSilences(path);
  const limit = maxChunkSeconds(size, durationSeconds, chunkMaxBytes);
  return { durationSeconds, chunks: planChunks(durationSeconds, limit, silences) };
}

export function createTranscriptionService(deps: Deps): TranscriptionService {
  const { media, stt, pricing, config } = deps;

  const transcribeChunk = async (
    normalizedPath: string,
    workDir: string,
    chunk: ChunkRange,
    index: number,
    isSingleChunk: boolean,
  ) => {
    let path = normalizedPath;
    if (!isSingleChunk) {
      path = join(workDir, `chunk-${index}.mp3`);
      await media.extractRange(normalizedPath, path, chunk.start, chunk.duration);
    }
    const transcript = await stt.transcribe({
      path,
      durationSeconds: chunk.duration,
      language: config.languageHint,
    });
    return { offset: chunk.start, transcript };
  };

  return {
    async transcribeFile(inputPath, workDir) {
      const normalizedPath = join(workDir, 'normalized.mp3');
      await media.normalizeAudio(inputPath, normalizedPath);
      const { durationSeconds, chunks } = await planForFile(
        media,
        normalizedPath,
        config.chunkMaxBytes,
      );
      const parts = await mapWithConcurrency(chunks, config.concurrency, (chunk, index) =>
        transcribeChunk(normalizedPath, workDir, chunk, index, chunks.length === 1),
      );
      return {
        transcript: mergeTranscripts(parts, durationSeconds),
        model: config.sttModel,
        chunkCount: chunks.length,
        audioMinutes: Math.round((durationSeconds / 60) * 100) / 100,
        costUsd: pricing.sttCostUsd(config.sttModel, durationSeconds),
      };
    },
  };
}
