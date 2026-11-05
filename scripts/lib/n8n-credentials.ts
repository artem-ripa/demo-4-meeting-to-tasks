export interface N8nCredential {
  id: string;
  name: string;
  type: string;
  data: Record<string, unknown>;
}

export const WORKFLOW_IDS = {
  errorHandler: 'mttErrorHandler',
  processMeeting: 'mttProcessMeeting',
  reviewCallback: 'mttReviewCallback',
  intakeTelegram: 'mttIntakeTelegram',
  intakeWebhook: 'mttIntakeWebhook',
  dailyReminders: 'mttDailyReminders',
  intakeDrive: 'mttIntakeDrive',
} as const;

type Env = Record<string, string | undefined>;

const required = (env: Env, name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}. See .env.example.`);
  return value;
};

/** Credential IDs match the placeholders in n8n/workflows, so imports need no remapping. */
export function buildCredentials(env: Env): N8nCredential[] {
  const credentials: N8nCredential[] = [
    {
      id: 'CRED_WORKER_API_KEY',
      name: 'media-worker API key',
      type: 'httpHeaderAuth',
      data: { name: 'x-api-key', value: required(env, 'WORKER_API_KEY') },
    },
    {
      id: 'CRED_INTAKE_WEBHOOK',
      name: 'Intake webhook token',
      type: 'httpHeaderAuth',
      data: { name: 'x-intake-token', value: required(env, 'INTAKE_WEBHOOK_TOKEN') },
    },
    {
      id: 'CRED_NOTION',
      name: 'Notion',
      type: 'notionApi',
      data: { apiKey: required(env, 'NOTION_TOKEN') },
    },
    {
      id: 'CRED_TELEGRAM',
      name: 'Telegram bot',
      type: 'telegramApi',
      data: {
        accessToken: required(env, 'TELEGRAM_BOT_TOKEN'),
        baseUrl: env.TELEGRAM_API_BASE ?? 'https://api.telegram.org',
      },
    },
    {
      id: 'CRED_POSTGRES',
      name: 'Automation Postgres',
      type: 'postgres',
      data: {
        host: 'postgres',
        port: 5432,
        database: 'automation',
        user: required(env, 'POSTGRES_USER'),
        password: required(env, 'POSTGRES_PASSWORD'),
        ssl: 'disable',
      },
    },
  ];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    credentials.push({
      id: 'CRED_GOOGLE_DRIVE',
      name: 'Google Drive',
      type: 'googleDriveOAuth2Api',
      data: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    });
  }
  return credentials;
}

/** Sub-workflows and the error handler go first, so anything that calls them finds them live. */
export function workflowsToPublish(env: Env): string[] {
  const { intakeDrive, ...always } = WORKFLOW_IDS;
  const ids: string[] = Object.values(always);
  return env.ENABLE_DRIVE_INTAKE === 'true' ? [...ids, intakeDrive] : ids;
}
