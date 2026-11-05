/**
 * Runs the real n8n workflows, Postgres and media-worker in Docker against mocked external
 * APIs, then checks the behaviour end to end. No API keys or network services are needed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const N8N_PORT = process.env.E2E_N8N_PORT ?? '15678';
const MOCK = 'http://127.0.0.1:14010';
const N8N = `http://127.0.0.1:${N8N_PORT}`;
const ADMIN_CHAT = 111;
const OWNER_CHAT = 222;
const STRANGER_CHAT = 999;
const MEETINGS_DS = 'ds-meetings';
const TASKS_DS = 'ds-tasks';
const PEOPLE_DS = 'ds-people';
const WEBHOOK_TOKEN = randomBytes(16).toString('hex');

const composeArgs = ['-p', 'mtt-e2e', '-f', 'docker-compose.yml', '-f', 'docker-compose.e2e.yml'];

const env: NodeJS.ProcessEnv = {
  ...process.env,
  N8N_PORT,
  WORKER_API_KEY: randomBytes(24).toString('hex'),
  OPENAI_API_KEY: 'test-openai-key',
  LLM_PROVIDER: 'openai',
  LLM_MODEL: 'mock-llm',
  LLM_EFFORT: 'low',
  ANTHROPIC_API_KEY: '',
  BOT_LANGUAGE: 'uk',
  N8N_ENCRYPTION_KEY: randomBytes(24).toString('hex'),
  POSTGRES_USER: 'n8n',
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  POSTGRES_DB: 'n8n',
  NOTION_TOKEN: 'test-notion-token',
  NOTION_MEETINGS_DS_ID: MEETINGS_DS,
  NOTION_TASKS_DS_ID: TASKS_DS,
  NOTION_PEOPLE_DS_ID: PEOPLE_DS,
  TELEGRAM_BOT_TOKEN: '123456789:test-telegram-token-for-the-mock-only',
  TELEGRAM_API_BASE: 'http://mock-apis:4010/telegram',
  TELEGRAM_ALLOWED_CHAT_IDS: `${ADMIN_CHAT}`,
  TELEGRAM_ADMIN_CHAT_ID: `${ADMIN_CHAT}`,
  TELEGRAM_MANAGER_CHAT_ID: `${ADMIN_CHAT}`,
  INTAKE_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
  BOOTSTRAP_COMPOSE_ARGS: composeArgs.join(' '),
};

function compose(...args: string[]): string {
  return execFileSync('docker', ['compose', ...composeArgs, ...args], { env, encoding: 'utf8' });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(label: string, read: () => Promise<T | undefined>, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${label}`);
    await sleep(500);
  }
}

interface RichText {
  plain_text?: string;
}
interface MockPage {
  id: string;
  url: string;
  dataSourceId: string;
  properties: Record<
    string,
    {
      rich_text?: RichText[];
      select?: { name: string } | null;
      number?: number | null;
      relation?: { id: string }[];
      checkbox?: boolean;
    }
  >;
  children: unknown[];
}
interface MockState {
  pages: MockPage[];
  telegram: {
    method: string;
    body: {
      chat_id?: number | string;
      text?: string;
      reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] };
    };
  }[];
  webhook: { url: string } | null;
  authFailures: number;
}

const getState = async () => (await (await fetch(`${MOCK}/__test/state`)).json()) as MockState;
const control = (path: string, body: unknown = {}) =>
  fetch(`${MOCK}/__test/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const meetings = (state: MockState) => state.pages.filter((p) => p.dataSourceId === MEETINGS_DS);
const tasks = (state: MockState) => state.pages.filter((p) => p.dataSourceId === TASKS_DS);
const statusOf = (page: MockPage | undefined) => page?.properties.Status?.select?.name;
const textOf = (page: MockPage | undefined, name: string) =>
  (page?.properties[name]?.rich_text ?? []).map((item) => item.plain_text ?? '').join('');
const sent = (state: MockState, method = 'sendMessage') =>
  state.telegram.filter((call) => call.method === method);

const results: string[] = [];
function check(name: string, condition: boolean, detail?: unknown): void {
  if (!condition) {
    throw new Error(
      `FAILED: ${name}${detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`,
    );
  }
  results.push(name);
  console.log(`  ok  ${name}`);
}

let audioDir = '';
function makeAudio(seconds: number): Buffer {
  const path = join(audioDir, `tone-${seconds}.wav`);
  execFileSync('ffmpeg', [
    '-nostdin',
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${200 + seconds * 10}:duration=${seconds}`,
    path,
  ]);
  return readFileSync(path);
}

async function upload(file: Buffer | null, token = WEBHOOK_TOKEN, title = 'Планерка') {
  const form = new FormData();
  form.set('title', title);
  form.set('meetingDate', '2026-11-05T10:00:00+02:00');
  if (file)
    form.set('file', new Blob([new Uint8Array(file)], { type: 'audio/wav' }), 'meeting.wav');
  return fetch(`${N8N}/webhook/meetings`, {
    method: 'POST',
    headers: { 'x-intake-token': token },
    body: form,
  });
}

const press = (data: string, chatId = ADMIN_CHAT, id = randomBytes(4).toString('hex')) =>
  control('deliver', {
    update_id: 1,
    callback_query: { id, data, message: { message_id: 101, chat: { id: chatId } } },
  });

const reviewFor = (state: MockState, title: string) =>
  sent(state).find((call) => call.body.text?.includes(`📋 ${title}`));

function buttonData(state: MockState, title: string, label: string): string {
  const keyboard = reviewFor(state, title)?.body.reply_markup?.inline_keyboard ?? [];
  const button = keyboard.flat().find((candidate) => candidate.text === label);
  if (!button) throw new Error(`Button not found: ${label}`);
  return button.callback_data;
}

async function testWebhookAuth() {
  console.log('\nWebhook intake');
  const wrongToken = await upload(makeAudio(1), 'wrong');
  check('rejects a wrong token', wrongToken.status === 403, wrongToken.status);
  const noFile = await upload(null);
  check('rejects a missing file with 400', noFile.status === 400, noFile.status);
}

async function testHappyPath() {
  console.log('\nProcessing and review');
  const audio = makeAudio(2);
  const accepted = await upload(audio);
  check('accepts an upload with 202', accepted.status === 202, accepted.status);

  const state = await waitFor('review message', async () => {
    const current = await getState();
    return reviewFor(current, 'Планерка') ? current : undefined;
  });
  const meeting = meetings(state)[0];
  check(
    'creates one meeting pending review',
    statusOf(meeting) === 'Pending review',
    statusOf(meeting),
  );
  check('stores the summary', textOf(meeting, 'Summary').includes('реліз'));
  check('stores the prompt version', textOf(meeting, 'Prompt version') === 'extract.v1');
  check(
    'stores the estimated cost',
    typeof meeting?.properties['Cost USD']?.number === 'number' ||
      meeting?.properties['Cost USD']?.number === null,
  );
  check('writes the page body', (meeting?.children.length ?? 0) > 0);
  check('uses the Notion credential', state.authFailures === 0, state.authFailures);

  const review = reviewFor(state, 'Планерка')?.body.text ?? '';
  check('review shows canonical owners', review.includes('Taras Melnychuk'));
  check('review flags the invented task', review.includes('⚠️ Вигадана задача'));
  check(
    'review goes to the admin chat',
    reviewFor(state, 'Планерка')?.body.chat_id === String(ADMIN_CHAT),
  );
  const keyboard = reviewFor(state, 'Планерка')?.body.reply_markup?.inline_keyboard.flat() ?? [];
  check(
    'callback data fits 64 bytes',
    keyboard.every((b) => Buffer.byteLength(b.callback_data) <= 64),
  );
  await sleep(1500);

  await upload(audio);
  await waitFor('duplicate notice', async () => {
    const current = await getState();
    return sent(current).some((call) => call.body.text?.includes('уже оброблено'))
      ? true
      : undefined;
  });
  check('a repeated upload creates no second meeting', meetings(await getState()).length === 1);
}

async function testReview() {
  console.log('\nHuman in the loop');
  let state = await getState();
  const toggleThird = buttonData(state, 'Планерка', '⬜ 3');
  await press(toggleThird);
  const toggled = await waitFor('toggle saved', async () => {
    const current = await getState();
    const draft = JSON.parse(textOf(meetings(current)[0], 'Draft JSON')) as {
      items: { selected: boolean }[];
    };
    return draft.items[2]?.selected ? current : undefined;
  });
  check('a toggle updates the draft in Notion', true);
  check('a toggle edits the review message', sent(toggled, 'editMessageText').length >= 1);
  check('no tasks exist before confirmation', tasks(toggled).length === 0);

  await press(toggleThird);
  await waitFor('toggle reverted', async () => {
    const current = await getState();
    const draft = JSON.parse(textOf(meetings(current)[0], 'Draft JSON')) as {
      items: { selected: boolean }[];
    };
    return draft.items[2]?.selected === false ? true : undefined;
  });

  state = await getState();
  const confirm = buttonData(state, 'Планерка', 'Підтвердити вибір');
  await Promise.all([press(confirm), press(confirm), press(confirm)]);
  await waitFor('meeting done', async () => {
    const current = await getState();
    return statusOf(meetings(current)[0]) === 'Done' ? current : undefined;
  });
  await sleep(3000);
  state = await getState();
  check(
    'three simultaneous presses create each task once',
    tasks(state).length === 2,
    tasks(state).length,
  );
  const release = tasks(state).find((task) => textOf(task, 'Source quote').includes('реліз'));
  const person = state.pages.find(
    (page) => page.dataSourceId === PEOPLE_DS && JSON.stringify(page.properties).includes('Taras'),
  );
  check('a task relates to its owner', release?.properties.Owner?.relation?.[0]?.id === person?.id);
  check(
    'a task relates to its meeting',
    release?.properties.Meeting?.relation?.[0]?.id === meetings(state)[0]?.id,
  );
  check(
    'the invented task stays out when deselected',
    !tasks(state).some((task) => textOf(task, 'Source quote').includes('немає')),
  );
  check(
    'the owner is notified',
    sent(state).some(
      (call) => call.body.chat_id === String(OWNER_CHAT) && call.body.text?.includes('реліз'),
    ),
  );

  await press(confirm);
  await sleep(2500);
  check('a press after completion changes nothing', tasks(await getState()).length === 2);
}

async function testTelegramIntake() {
  console.log('\nTelegram intake');
  await control('clear-telegram');
  await fetch(`${MOCK}/__test/telegram-file`, {
    method: 'POST',
    body: new Uint8Array(makeAudio(3)),
  });

  const message = (extra: object, chatId = ADMIN_CHAT) =>
    control('deliver', {
      update_id: 2,
      message: {
        message_id: 5,
        date: 1_793_880_000,
        chat: { id: chatId },
        from: { first_name: 'Tester' },
        ...extra,
      },
    });

  await message({ text: 'привіт' }, STRANGER_CHAT);
  await message({ voice: { file_id: 'stranger', file_size: 100 } }, STRANGER_CHAT);
  await sleep(2500);
  check('ignores chats outside the whitelist', sent(await getState()).length === 0);

  await message({ text: 'привіт' });
  await waitFor('help', async () =>
    sent(await getState()).some((c) => c.body.text?.includes('Надішліть голосове'))
      ? true
      : undefined,
  );
  check('answers plain text with help', true);

  await message({ video: { file_id: 'big', file_size: 30 * 1024 * 1024 } });
  await waitFor('too large', async () =>
    sent(await getState()).some((c) => c.body.text?.includes('Google Drive')) ? true : undefined,
  );
  check('explains the 20 MB limit and offers Drive', true);

  await message({ voice: { file_id: 'voice-1', file_size: 1000 }, caption: 'Голосова нарада' });
  const state = await waitFor('voice review', async () => {
    const current = await getState();
    return reviewFor(current, 'Голосова нарада') ? current : undefined;
  });
  check(
    'a voice message reaches review',
    sent(state).some((c) => c.body.text?.includes('Обробляю')),
  );
  check(
    'the meeting source is telegram',
    JSON.stringify(meetings(state).at(-1)?.properties.Source).includes('telegram'),
  );

  await press(buttonData(state, 'Голосова нарада', '❌ Скасувати'));
  await waitFor('cancel', async () =>
    statusOf(meetings(await getState()).at(-1)) === 'Cancelled' ? true : undefined,
  );
  check('cancel marks the meeting and creates no tasks', tasks(await getState()).length === 2);
}

async function testLargeUpload() {
  console.log('\nLarge recording');
  const audio = makeAudio(700);
  check('the test file exceeds the Telegram limit', audio.length > 50 * 1024 * 1024, audio.length);
  const accepted = await upload(audio, WEBHOOK_TOKEN, 'Велика нарада');
  check('accepts a large upload', accepted.status === 202, accepted.status);
  await waitFor('large recording review', async () =>
    reviewFor(await getState(), 'Велика нарада') ? true : undefined,
  );
  check('a large recording reaches review through n8n', true);
}

async function testFailures() {
  console.log('\nFailure handling');
  await control('clear-telegram');
  await control('fail', { llm: true });
  const audio = makeAudio(4);
  await upload(audio, WEBHOOK_TOKEN, 'Збійна нарада');
  const state = await waitFor('failure handling', async () => {
    const current = await getState();
    const page = meetings(current).find((m) =>
      JSON.stringify(m.properties.Title).includes('Збійна'),
    );
    const notified = sent(current).some((c) => c.body.text?.includes('Не вдалося обробити'));
    return statusOf(page) === 'Failed' && notified ? current : undefined;
  });
  const alert = sent(state).find((c) => c.body.text?.includes('Workflow failed'))?.body.text ?? '';
  check(
    'the admin gets an alert naming workflow and node',
    alert.includes('process-meeting') && alert.includes('Extract outcomes'),
    alert,
  );
  check('the alert carries no token', !alert.includes('test-telegram-token'));
  check('the user gets a clear message', true);

  await control('fail', { llm: false });
  await upload(audio, WEBHOOK_TOKEN, 'Збійна нарада');
  const retried = await waitFor('retry', async () => {
    const current = await getState();
    return meetings(current).some(
      (m) =>
        JSON.stringify(m.properties.Title).includes('Збійна') && statusOf(m) === 'Pending review',
    )
      ? current
      : undefined;
  });
  check('a failed recording can be re-uploaded', reviewFor(retried, 'Збійна нарада') !== undefined);

  // A failure halfway through confirmation must not lose or duplicate anything.
  const tasksBefore = tasks(retried).length;
  await control('fail', { notionTaskCreate: 1 });
  const all = buttonData(retried, 'Збійна нарада', '✅ Створити всі');
  await press(all);
  await waitFor('review failure notice', async () =>
    sent(await getState()).some((c) => c.body.text?.includes('Не вдалося створити'))
      ? true
      : undefined,
  );
  const page = () =>
    getState().then((s) =>
      meetings(s).find(
        (m) => JSON.stringify(m.properties.Title).includes('Збійна') && statusOf(m) !== 'Failed',
      ),
    );
  check('a failed confirmation stays pending review', statusOf(await page()) === 'Pending review');
  await press(all);
  const done = await waitFor('confirmation retried', async () => {
    const current = await getState();
    const target = meetings(current).find(
      (m) => JSON.stringify(m.properties.Title).includes('Збійна') && statusOf(m) === 'Done',
    );
    return target ? current : undefined;
  });
  await sleep(1500);
  const created = tasks(await getState()).length - tasksBefore;
  check('a retried confirmation creates each task once', created === 3, created);
  check('state remained consistent', meetings(done).length >= 3);
}

async function testReminders() {
  console.log('\nDaily reminders');
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
    timeZone: 'Europe/Kyiv',
  });
  const state = await getState();
  const person = state.pages.find(
    (page) => page.dataSourceId === PEOPLE_DS && JSON.stringify(page.properties).includes('Taras'),
  );
  const dueTask = (title: string) => ({
    parent: { data_source_id: TASKS_DS },
    properties: {
      Title: { title: [{ text: { content: title } }] },
      'Due date': { date: { start: tomorrow } },
      Status: { select: { name: 'To do' } },
      Owner: { relation: [{ id: person?.id }] },
    },
  });
  await control('seed-page', dueTask('Завтрашня задача'));
  await control('clear-telegram');

  const run = () =>
    spawnSync(
      'docker',
      [
        'compose',
        ...composeArgs,
        'exec',
        '-T',
        '-e',
        'N8N_RUNNERS_BROKER_PORT=5699',
        'n8n',
        'n8n',
        'execute',
        '--id=mttDailyReminders',
      ],
      { env, encoding: 'utf8' },
    );
  const first = run();
  check('the reminder workflow runs', first.status === 0, first.stderr.slice(-300));
  const after = await getState();
  check(
    'the owner gets a reminder',
    sent(after).some(
      (c) => c.body.chat_id === String(OWNER_CHAT) && c.body.text?.includes('Завтрашня задача'),
    ),
  );
  check(
    'the manager gets a digest',
    sent(after).some(
      (c) => c.body.chat_id === String(ADMIN_CHAT) && c.body.text?.includes('Дайджест'),
    ),
  );
  const count = sent(after).length;
  run();
  check('a second run on the same day sends nothing', sent(await getState()).length === count);
}

async function seedPeople() {
  await control('seed-page', {
    parent: { data_source_id: PEOPLE_DS },
    properties: {
      Name: { title: [{ text: { content: 'Taras Melnychuk' } }] },
      Aliases: { rich_text: [{ text: { content: 'Тарас, Taras' } }] },
      'Telegram chat ID': { rich_text: [{ text: { content: String(OWNER_CHAT) } }] },
    },
  });
  await control('seed-page', {
    parent: { data_source_id: PEOPLE_DS },
    properties: {
      Name: { title: [{ text: { content: 'Mark Dolan' } }] },
      Aliases: { rich_text: [{ text: { content: 'Марк, Mark' } }] },
    },
  });
}

function bootstrap() {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/bootstrap-n8n.ts'], {
    env,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`bootstrap failed: ${result.stdout}${result.stderr}`);
}

async function main() {
  audioDir = mkdtempSync(join(tmpdir(), 'mtt-e2e-'));
  writeFileSync(join(audioDir, '.keep'), '');
  try {
    console.log('Starting the stack...');
    compose('down', '-v', '--remove-orphans');
    compose('up', '-d', '--build', '--wait');
    bootstrap();
    await waitFor('n8n after restart', async () =>
      (await fetch(`${N8N}/healthz`)).ok ? true : undefined,
    );
    await waitFor('Telegram webhook registration', async () =>
      (await getState()).webhook ? true : undefined,
    );
    // n8n reports healthy slightly before it finishes activating published workflows.
    await waitFor('webhook activation', async () =>
      (await upload(null, 'not-the-token')).status === 403 ? true : undefined,
    );
    await seedPeople();

    await testWebhookAuth();
    await testHappyPath();
    await testReview();
    await testTelegramIntake();
    await testLargeUpload();
    await testFailures();
    await testReminders();
    console.log(`\nAll ${results.length} checks passed.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error('\nKeep the stack for debugging with KEEP_STACK=1.');
    process.exitCode = 1;
  } finally {
    rmSync(audioDir, { recursive: true, force: true });
    if (!process.env.KEEP_STACK) compose('down', '-v', '--remove-orphans');
  }
}

void main();
