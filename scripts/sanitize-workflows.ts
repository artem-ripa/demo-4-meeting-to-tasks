import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runScript } from './lib/env.js';
import { findForbiddenValues, formatWorkflow, sanitizeWorkflow } from './lib/sanitize.js';

const DIRECTORY = 'n8n/workflows';

/**
 * Cleans exported workflows in place. With --check it changes nothing and fails instead,
 * which is how CI proves that committed workflows contain no instance data.
 */
runScript(async () => {
  const checkOnly = process.argv.includes('--check');
  const problems: string[] = [];

  for (const file of readdirSync(DIRECTORY).filter((name) => name.endsWith('.json'))) {
    const path = join(DIRECTORY, file);
    const original = readFileSync(path, 'utf8');
    const sanitized = sanitizeWorkflow(JSON.parse(original) as Record<string, unknown>);
    const output = formatWorkflow(sanitized);

    if (output !== original) {
      if (checkOnly) problems.push(`${file}: not sanitized, run npm run sanitize`);
      else writeFileSync(path, output);
    }
    for (const label of findForbiddenValues(sanitized)) {
      problems.push(`${file}: contains a ${label}`);
    }
  }

  if (problems.length > 0) throw new Error(problems.join('\n'));
  console.log(checkOnly ? 'Workflows are sanitized.' : 'Workflows sanitized.');
});
