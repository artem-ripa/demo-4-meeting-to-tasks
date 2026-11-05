/** Reads required variables, reporting every missing name at once and never a value. */
export function requireEnv<K extends string>(...names: K[]): Record<K, string> {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}. See .env.example.`);
  }
  return Object.fromEntries(names.map((name) => [name, process.env[name]])) as Record<K, string>;
}

/** Top-level runner for scripts: prints only the message, so SDK error bodies stay out of logs. */
export function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Script failed');
    process.exit(1);
  });
}
