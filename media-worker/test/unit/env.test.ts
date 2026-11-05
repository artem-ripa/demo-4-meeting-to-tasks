import { describe, expect, it } from 'vitest';
import { ConfigError, loadEnv } from '../../src/config/env.js';

const valid = {
  WORKER_API_KEY: 'a'.repeat(32),
  OPENAI_API_KEY: 'test-openai',
  ANTHROPIC_API_KEY: 'test-anthropic',
};

describe('loadEnv', () => {
  it('applies defaults to a minimal valid environment', () => {
    const env = loadEnv(valid);
    expect(env.LLM_PROVIDER).toBe('anthropic');
    expect(env.STT_MODEL).toBe('whisper-1');
    expect(env.MEETING_TIMEZONE).toBe('Europe/Kyiv');
    expect(env.STT_LANGUAGE_HINT).toBeUndefined();
  });

  it('treats empty strings as unset', () => {
    const env = loadEnv({ ...valid, STT_LANGUAGE_HINT: '' });
    expect(env.STT_LANGUAGE_HINT).toBeUndefined();
  });

  it('names missing variables', () => {
    expect(() => loadEnv({ ...valid, WORKER_API_KEY: undefined })).toThrow(ConfigError);
    expect(() => loadEnv({ ...valid, OPENAI_API_KEY: '' })).toThrow(/OPENAI_API_KEY/);
  });

  it('requires the Anthropic key only for the Anthropic provider', () => {
    const noAnthropic = { ...valid, ANTHROPIC_API_KEY: undefined };
    expect(() => loadEnv(noAnthropic)).toThrow(/ANTHROPIC_API_KEY/);
    expect(loadEnv({ ...noAnthropic, LLM_PROVIDER: 'openai' }).LLM_PROVIDER).toBe('openai');
  });

  it('rejects a chunk size above the provider limit without echoing secrets', () => {
    const secret = 'super-secret-value';
    const attempt = () => loadEnv({ ...valid, OPENAI_API_KEY: secret, STT_CHUNK_MAX_MB: '25' });
    expect(attempt).toThrow(/STT_CHUNK_MAX_MB/);
    expect(attempt).not.toThrow(new RegExp(secret));
  });
});
