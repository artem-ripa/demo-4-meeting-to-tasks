import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { buildApp } from './app.js';
import { ConfigError, loadEnv, type Env } from './config/env.js';
import { runProcess } from './lib/process.js';
import { createAnthropicLlm } from './providers/anthropic.js';
import type { LlmClient } from './providers/llm.js';
import { createOpenAiLlm } from './providers/openai.js';
import { createOpenAiStt } from './providers/stt.js';
import { createExtractionService } from './services/extraction.js';
import { createFfmpegTools } from './services/media.js';
import { loadPricing, type Pricing } from './services/pricing.js';
import { loadPrompts } from './services/prompts.js';
import { createTranscriptionService } from './services/transcription.js';

async function isFfmpegAvailable(): Promise<boolean> {
  try {
    return (await runProcess('ffmpeg', ['-version'])).exitCode === 0;
  } catch {
    return false;
  }
}

function buildTranscription(env: Env, pricing: Pricing) {
  // Retries are handled by withRetry so that every provider follows the same policy.
  const client = new OpenAI({
    apiKey: env.OPENAI_API_KEY,
    timeout: env.STT_TIMEOUT_MS,
    maxRetries: 0,
  });
  return createTranscriptionService({
    media: createFfmpegTools(),
    stt: createOpenAiStt({ client, model: env.STT_MODEL }),
    pricing,
    config: {
      sttModel: env.STT_MODEL,
      chunkMaxBytes: env.STT_CHUNK_MAX_MB * 1024 * 1024,
      concurrency: env.STT_CONCURRENCY,
      languageHint: env.STT_LANGUAGE_HINT,
    },
  });
}

function buildLlm(env: Env): LlmClient {
  const options = { timeout: env.LLM_TIMEOUT_MS, maxRetries: 0 };
  const common = { model: env.LLM_MODEL, effort: env.LLM_EFFORT };
  return env.LLM_PROVIDER === 'anthropic'
    ? createAnthropicLlm({
        ...common,
        client: new Anthropic({ ...options, apiKey: env.ANTHROPIC_API_KEY }),
      })
    : createOpenAiLlm({
        ...common,
        client: new OpenAI({ ...options, apiKey: env.OPENAI_API_KEY }),
      });
}

async function main(): Promise<void> {
  const env = loadEnv();
  const pricing = await loadPricing(env.PRICING_FILE);
  const app = buildApp(
    {
      apiKey: env.WORKER_API_KEY,
      logLevel: env.LOG_LEVEL,
      maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
      tmpDir: env.TMP_DIR,
      language: env.BOT_LANGUAGE,
    },
    {
      isFfmpegAvailable,
      transcription: buildTranscription(env, pricing),
      extraction: createExtractionService({
        llm: buildLlm(env),
        prompts: await loadPrompts(env.PROMPTS_DIR),
        pricing,
        config: {
          timeZone: env.MEETING_TIMEZONE,
          maxRepairAttempts: env.LLM_MAX_REPAIR_ATTEMPTS,
          contextCharLimit: env.LLM_CONTEXT_CHAR_LIMIT,
        },
      }),
    },
  );
  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((error: unknown) => {
  const message = error instanceof ConfigError ? error.message : 'media-worker failed to start';
  process.stderr.write(`${message}\n`);
  if (!(error instanceof ConfigError)) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
