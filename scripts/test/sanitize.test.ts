import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCredentials, workflowsToPublish } from '../lib/n8n-credentials.js';
import { findForbiddenValues, formatWorkflow, sanitizeWorkflow } from '../lib/sanitize.js';

const exported = () => ({
  id: 'mttProcessMeeting',
  name: 'process-meeting',
  active: true,
  versionId: 'real-version',
  meta: { instanceId: 'real-instance-id', templateCredsSetupCompleted: true },
  staticData: { lastChecked: 'x' },
  pinData: { 'Some node': [{ json: { transcript: 'private' } }] },
  tags: [{ id: 't', name: 'private' }],
  settings: {},
  connections: {},
  nodes: [
    {
      id: 'node-id',
      name: 'Notion call',
      type: 'n8n-nodes-base.httpRequest',
      parameters: {},
      webhookId: 'real-webhook',
      credentials: { notionApi: { id: 'realCredId', name: 'My personal Notion' } },
    },
    {
      id: 'node-id-2',
      name: 'Upload received',
      type: 'n8n-nodes-base.webhook',
      parameters: {},
      webhookId: 'real-webhook-2',
      credentials: { httpHeaderAuth: { id: 'realCredId2', name: 'Secret header' } },
    },
  ],
});

type Sanitized = ReturnType<typeof sanitizeWorkflow> & {
  nodes: { webhookId?: string; credentials: Record<string, { id: string; name: string }> }[];
};

describe('sanitizeWorkflow', () => {
  const result = sanitizeWorkflow(exported()) as Sanitized;

  it('removes instance data and pinned execution data', () => {
    expect(result).not.toHaveProperty('meta');
    expect(result).not.toHaveProperty('versionId');
    expect(result).not.toHaveProperty('staticData');
    expect(result.pinData).toEqual({});
    expect(result.tags).toEqual([]);
    expect(result.active).toBe(false);
  });

  it('replaces credential IDs and names with placeholders', () => {
    expect(result.nodes[0]?.credentials.notionApi).toEqual({ id: 'CRED_NOTION', name: 'Notion' });
    expect(JSON.stringify(result)).not.toMatch(/realCredId|My personal Notion|Secret header/);
  });

  it('gives the webhook node its own credential placeholder', () => {
    expect(result.nodes[1]?.credentials.httpHeaderAuth?.id).toBe('CRED_INTAKE_WEBHOOK');
  });

  it('drops webhook IDs, except the stable documented path', () => {
    expect(result.nodes[0]?.webhookId).toBeUndefined();
    expect(result.nodes[1]?.webhookId).toBe('meeting-intake');
  });

  it('is idempotent', () => {
    expect(formatWorkflow(sanitizeWorkflow(result))).toBe(formatWorkflow(result));
  });

  it('refuses an unknown credential type rather than leaking it', () => {
    const workflow = {
      nodes: [{ type: 'x', credentials: { somethingNew: { id: 'a', name: 'b' } } }],
    };
    expect(() => sanitizeWorkflow(workflow)).toThrow(/somethingNew/);
  });
});

describe('findForbiddenValues', () => {
  const withValue = (value: unknown) => ({ nodes: [{ parameters: { value } }] });

  it.each([
    ['Notion ID', '0123456789abcdef0123456789abcdef'],
    ['UUID', 'url: 12345678-1234-1234-1234-123456789abc'],
    ['Telegram token', 'bot123456789:AAFabcdefghijklmnopqrstuvwxyz012345'],
    ['API key', 'sk-abcdefghijklmnop'],
    ['long number', '123456789'],
    ['long number', 123456789],
    ['email', 'someone@example.com'],
    ['tunnel URL', 'https://my-tunnel.ngrok-free.app/webhook'],
    ['Drive ID', '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'],
  ])('flags a %s', (label, value) => {
    expect(findForbiddenValues(withValue(value))).toContain(label);
  });

  it('accepts env references, placeholders and ordinary settings', () => {
    const clean = withValue({
      url: '={{ $env.NOTION_API_BASE }}/v1/pages',
      chat: '={{ $env.TELEGRAM_ADMIN_CHAT_ID }}',
      credential: 'CRED_NOTION',
      timeout: 3600000,
      version: 4.2,
    });
    expect(findForbiddenValues({ ...clean, id: '12345678-1234-1234-1234-123456789abc' })).toEqual(
      [],
    );
  });
});

describe('committed workflows', () => {
  const directory = 'n8n/workflows';
  const files = readdirSync(directory).filter((name) => name.endsWith('.json'));
  const load = (file: string) =>
    JSON.parse(readFileSync(join(directory, file), 'utf8')) as Record<string, unknown>;

  it('include all seven workflows', () => {
    expect(files.sort()).toEqual([
      'daily-reminders.json',
      'error-handler.json',
      'intake-drive.json',
      'intake-telegram.json',
      'intake-webhook.json',
      'process-meeting.json',
      'review-callback.json',
    ]);
  });

  it.each(files)('%s is already sanitized', (file) => {
    const original = readFileSync(join(directory, file), 'utf8');
    expect(formatWorkflow(sanitizeWorkflow(load(file)))).toBe(original);
  });

  it.each(files)('%s has meaningful node names and short Code nodes', (file) => {
    const nodes = load(file).nodes as {
      name: string;
      type: string;
      parameters: { jsCode?: string };
    }[];
    for (const node of nodes) {
      expect(node.name).not.toMatch(/^(Code|HTTP Request|Set|If|Switch|Merge)\d*$/);
      if (node.parameters.jsCode) {
        expect(node.parameters.jsCode.split('\n').length).toBeLessThanOrEqual(10);
      }
    }
  });

  it.each(files)('%s explains itself with a sticky note and reports errors', (file) => {
    const workflow = load(file) as {
      name: string;
      nodes: { type: string }[];
      settings: { errorWorkflow?: string };
    };
    expect(workflow.nodes.some((node) => node.type === 'n8n-nodes-base.stickyNote')).toBe(true);
    if (workflow.name !== 'error-handler') {
      expect(workflow.settings.errorWorkflow).toBe('mttErrorHandler');
    }
  });

  it('use only credential IDs that bootstrap creates', () => {
    const env = {
      WORKER_API_KEY: 'x',
      INTAKE_WEBHOOK_TOKEN: 'x',
      NOTION_TOKEN: 'x',
      TELEGRAM_BOT_TOKEN: 'x',
      POSTGRES_USER: 'x',
      POSTGRES_PASSWORD: 'x',
      GOOGLE_CLIENT_ID: 'x',
      GOOGLE_CLIENT_SECRET: 'x',
    };
    const known = new Set(buildCredentials(env).map((credential) => credential.id));
    for (const file of files) {
      const used = JSON.stringify(load(file)).match(/CRED_[A-Z_]+/g) ?? [];
      for (const id of used) expect(known).toContain(id);
    }
  });
});

describe('buildCredentials', () => {
  const env = {
    WORKER_API_KEY: 'a',
    INTAKE_WEBHOOK_TOKEN: 'b',
    NOTION_TOKEN: 'c',
    TELEGRAM_BOT_TOKEN: 'd',
    POSTGRES_USER: 'e',
    POSTGRES_PASSWORD: 'f',
  };

  it('uses the real Telegram API unless told otherwise', () => {
    const telegram = buildCredentials(env).find((c) => c.id === 'CRED_TELEGRAM');
    expect(telegram?.data.baseUrl).toBe('https://api.telegram.org');
  });

  it('names a missing variable without printing values', () => {
    expect(() => buildCredentials({ ...env, NOTION_TOKEN: undefined })).toThrow(/NOTION_TOKEN/);
  });

  it('includes Drive only when configured', () => {
    expect(buildCredentials(env).map((c) => c.id)).not.toContain('CRED_GOOGLE_DRIVE');
    const withDrive = { ...env, GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'h' };
    expect(buildCredentials(withDrive).map((c) => c.id)).toContain('CRED_GOOGLE_DRIVE');
  });
});

describe('workflowsToPublish', () => {
  it('publishes the error handler and sub-workflows first and skips Drive by default', () => {
    const ids = workflowsToPublish({});
    expect(ids[0]).toBe('mttErrorHandler');
    expect(ids.indexOf('mttProcessMeeting')).toBeLessThan(ids.indexOf('mttIntakeTelegram'));
    expect(ids).not.toContain('mttIntakeDrive');
  });

  it('publishes Drive when enabled', () => {
    expect(workflowsToPublish({ ENABLE_DRIVE_INTAKE: 'true' })).toContain('mttIntakeDrive');
  });
});
