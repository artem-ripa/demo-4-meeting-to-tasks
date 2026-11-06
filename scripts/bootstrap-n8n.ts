import { spawnSync } from 'node:child_process';
import { runScript } from './lib/env.js';
import { buildCredentials, workflowsToPublish } from './lib/n8n-credentials.js';

/** Extra `docker compose` arguments, for example to target the e2e stack. */
const composeArgs = (process.env.BOOTSTRAP_COMPOSE_ARGS ?? '').split(' ').filter(Boolean);

function compose(args: string[], input?: string): void {
  const result = spawnSync('docker', ['compose', ...composeArgs, ...args], {
    input,
    // Output is captured rather than shown, because n8n can echo what it imports.
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(
      `docker compose ${args[0] ?? ''} ${args[1] ?? ''} failed (exit ${result.status})`,
    );
  }
}

runScript(async () => {
  const credentials = JSON.stringify(buildCredentials(process.env));
  const path = '/tmp/mtt-credentials.json';

  console.log('Importing credentials...');
  compose(['exec', '-T', 'n8n', 'sh', '-c', `umask 077 && cat > ${path}`], credentials);
  try {
    compose(['exec', '-T', 'n8n', 'n8n', 'import:credentials', `--input=${path}`]);
  } finally {
    compose(['exec', '-T', 'n8n', 'rm', '-f', path]);
  }

  console.log('Importing workflows...');
  // docker cp leaves root-owned files that the n8n user cannot remove on the next run.
  const removeWorkflowCopy = () =>
    compose(['exec', '-T', '-u', 'root', 'n8n', 'rm', '-rf', '/tmp/mtt-workflows']);
  removeWorkflowCopy();
  compose(['cp', 'n8n/workflows', 'n8n:/tmp/mtt-workflows']);
  try {
    compose([
      'exec',
      '-T',
      'n8n',
      'n8n',
      'import:workflow',
      '--separate',
      '--input=/tmp/mtt-workflows',
    ]);
  } finally {
    removeWorkflowCopy();
  }

  console.log('Publishing workflows...');
  for (const id of workflowsToPublish(process.env)) {
    compose(['exec', '-T', 'n8n', 'n8n', 'publish:workflow', `--id=${id}`]);
  }

  console.log('Restarting n8n so that triggers and webhooks register...');
  compose(['restart', 'n8n']);
  console.log(
    `Done. Open http://localhost:${process.env.N8N_PORT ?? '5678'} to create the owner account.`,
  );
});
