import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** Runs `fn` with a private directory that is removed afterwards, even when `fn` throws. */
export async function withTempDir<T>(
  baseDir: string,
  fn: (directory: string) => Promise<T>,
): Promise<T> {
  await mkdir(baseDir, { recursive: true });
  const directory = await mkdtemp(join(baseDir, 'job-'));
  try {
    return await fn(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
