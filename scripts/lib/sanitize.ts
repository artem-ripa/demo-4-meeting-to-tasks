type Json = Record<string, unknown>;

interface CredentialPlaceholder {
  id: string;
  name: string;
}

const PLACEHOLDERS: Record<string, CredentialPlaceholder> = {
  httpHeaderAuth: { id: 'CRED_WORKER_API_KEY', name: 'media-worker API key' },
  notionApi: { id: 'CRED_NOTION', name: 'Notion' },
  telegramApi: { id: 'CRED_TELEGRAM', name: 'Telegram bot' },
  postgres: { id: 'CRED_POSTGRES', name: 'Automation Postgres' },
  googleDriveOAuth2Api: { id: 'CRED_GOOGLE_DRIVE', name: 'Google Drive' },
};

const WEBHOOK_CREDENTIAL: CredentialPlaceholder = {
  id: 'CRED_INTAKE_WEBHOOK',
  name: 'Intake webhook token',
};

/** Static paths that the documentation refers to; they identify nothing about an instance. */
const STABLE_WEBHOOK_IDS: Record<string, string> = {
  'n8n-nodes-base.webhook': 'meeting-intake',
  'n8n-nodes-base.telegramTrigger': 'telegram-intake',
};

const INSTANCE_FIELDS = new Set([
  'meta',
  'versionId',
  'activeVersionId',
  'activeVersion',
  'versionCounter',
  'staticData',
  'shared',
  'triggerCount',
  'createdAt',
  'updatedAt',
  'isArchived',
  'homeProject',
  'scopes',
  'usedCredentials',
  'sharedWithProjects',
]);

function sanitizeCredentials(node: Json): Json {
  if (!node.credentials) return node;
  const credentials = Object.fromEntries(
    Object.keys(node.credentials as Json).map((type) => {
      const placeholder =
        node.type === 'n8n-nodes-base.webhook' ? WEBHOOK_CREDENTIAL : PLACEHOLDERS[type];
      if (!placeholder) throw new Error(`No placeholder defined for credential type ${type}`);
      return [type, placeholder];
    }),
  );
  return { ...node, credentials };
}

function sanitizeWebhookId(node: Json): Json {
  const stable = STABLE_WEBHOOK_IDS[node.type as string];
  const rest = { ...node };
  delete rest.webhookId;
  return stable ? { ...rest, webhookId: stable } : rest;
}

/** Turns a raw n8n export into the committed form. Applying it twice changes nothing. */
export function sanitizeWorkflow(workflow: Json): Json {
  const kept = Object.entries(workflow).filter(([key]) => !INSTANCE_FIELDS.has(key));
  return {
    ...Object.fromEntries(kept),
    active: false,
    pinData: {},
    tags: [],
    nodes: (workflow.nodes as Json[]).map((node) => sanitizeWebhookId(sanitizeCredentials(node))),
  };
}

const FORBIDDEN: readonly { label: string; pattern: RegExp }[] = [
  { label: 'Notion ID', pattern: /\b[0-9a-f]{32}\b/i },
  { label: 'UUID', pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
  { label: 'Telegram token', pattern: /\d{6,12}:[A-Za-z0-9_-]{20,}/ },
  { label: 'API key', pattern: /\b(?:sk|ntn|secret)[-_][A-Za-z0-9_-]{10,}\b/ },
  { label: 'long number', pattern: /(?<![\w.])-?\d{7,}(?![\w.])/ },
  { label: 'email', pattern: /[\w.+-]+@[\w-]+\.[a-z]{2,}/i },
  {
    label: 'tunnel URL',
    pattern: /[\w-]+\.(?:ngrok(?:-free)?\.(?:app|io|dev)|trycloudflare\.com)/i,
  },
  { label: 'Drive ID', pattern: /\b1[A-Za-z0-9_-]{32,43}\b/ },
];

// Node IDs are random and meaningless, and a timeout is a setting rather than an identifier.
const SKIPPED_KEYS = new Set(['id', 'timeout']);

function collectStrings(value: unknown, found: string[]): void {
  if (typeof value === 'string') {
    found.push(value);
  } else if (typeof value === 'number') {
    found.push(String(value));
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, found);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (!SKIPPED_KEYS.has(key)) collectStrings(item, found);
    }
  }
}

/** Scans for values that should have been replaced with env references or placeholders. */
export function findForbiddenValues(workflow: Json): string[] {
  const values: string[] = [];
  collectStrings(workflow, values);
  const problems = new Set<string>();
  for (const value of values) {
    for (const { label, pattern } of FORBIDDEN) {
      if (pattern.test(value)) problems.add(label);
    }
  }
  return [...problems];
}

export const formatWorkflow = (workflow: unknown) => `${JSON.stringify(workflow, null, 2)}\n`;
