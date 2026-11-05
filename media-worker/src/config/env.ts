import { z } from 'zod';

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const envSchema = z
  .object({
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    WORKER_API_KEY: z.string().min(16, 'must be at least 16 characters'),
    MAX_UPLOAD_MB: z.coerce.number().int().positive().default(1024),
    TMP_DIR: z.string().default('/tmp/media-worker'),
    PROMPTS_DIR: z.string().default('prompts'),
    PRICING_FILE: z.string().default('config/pricing.json'),

    OPENAI_API_KEY: optionalString,
    STT_MODEL: z.string().default('whisper-1'),
    STT_LANGUAGE_HINT: z.preprocess(emptyToUndefined, z.enum(['uk', 'en']).optional()),
    STT_CHUNK_MAX_MB: z.coerce.number().positive().max(24).default(20),
    STT_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(3),
    STT_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),

    LLM_PROVIDER: z.enum(['anthropic', 'openai']).default('anthropic'),
    LLM_MODEL: z.string().default('claude-opus-5-5'),
    LLM_EFFORT: z.enum(['low', 'medium', 'high']).default('high'),
    ANTHROPIC_API_KEY: optionalString,
    LLM_MAX_REPAIR_ATTEMPTS: z.coerce.number().int().min(0).max(2).default(2),
    LLM_CONTEXT_CHAR_LIMIT: z.coerce.number().int().positive().default(400_000),
    LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),

    MEETING_TIMEZONE: z.string().default('Europe/Kyiv'),
    BOT_LANGUAGE: z.enum(['uk', 'en']).default('uk'),
  })
  .superRefine((env, ctx) => {
    if (!env.OPENAI_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENAI_API_KEY'],
        message: 'required for speech-to-text',
      });
    }
    if (env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'required when LLM_PROVIDER=anthropic',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Parses the environment, naming every invalid variable but never echoing its value. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map(
    (issue) => `  ${issue.path.join('.')}: ${issue.message}`,
  );
  throw new ConfigError(`Invalid environment configuration:\n${problems.join('\n')}`);
}
