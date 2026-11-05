import { buildApp } from './app.js';
import { ConfigError, loadEnv } from './config/env.js';
import { runProcess } from './lib/process.js';

async function isFfmpegAvailable(): Promise<boolean> {
  try {
    return (await runProcess('ffmpeg', ['-version'])).exitCode === 0;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const env = loadEnv();
  const app = buildApp(
    {
      apiKey: env.WORKER_API_KEY,
      logLevel: env.LOG_LEVEL,
      maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
    },
    { isFfmpegAvailable },
  );
  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((error: unknown) => {
  const message = error instanceof ConfigError ? error.message : 'media-worker failed to start';
  process.stderr.write(`${message}\n`);
  if (!(error instanceof ConfigError)) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
