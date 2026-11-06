/**
 * In-memory stand-ins for Telegram, Notion and OpenAI, used only by the workflow e2e test.
 * Runs directly with Node's type stripping, so it stays dependency-free.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

type Json = Record<string, unknown>;

interface Page {
  id: string;
  object: 'page';
  url: string;
  dataSourceId: string;
  properties: Json;
  children: unknown[];
}

const TRANSCRIPT_LINES = [
  'Доброго ранку всім, починаємо планерку.',
  'Тарас підготує реліз до п’ятниці.',
  'Марку, надішли, будь ласка, договір клієнту завтра.',
];

const DRAFT_ITEMS = [
  {
    title: 'Підготувати реліз',
    description: 'Реліз до кінця тижня',
    owner: 'Тарас',
    ownerConfidence: 0.95,
    dueDate: '2026-11-06',
    priority: 'high',
    sourceQuote: 'Тарас підготує реліз до п’ятниці',
    timestamp: 5,
  },
  {
    title: 'Надіслати договір',
    description: 'Договір клієнту',
    owner: 'Марк',
    ownerConfidence: 0.9,
    dueDate: null,
    priority: 'medium',
    sourceQuote: 'надішли, будь ласка, договір клієнту завтра',
    timestamp: 10,
  },
  {
    title: 'Вигадана задача',
    description: 'Цього ніхто не казав',
    owner: 'Хтось Інший',
    ownerConfidence: 1,
    dueDate: null,
    priority: 'low',
    sourceQuote: 'цитата, якої немає в транскрипті',
    timestamp: 1,
  },
];

const state = {
  pages: [] as Page[],
  telegram: [] as { method: string; body: Json }[],
  webhook: null as { url: string; secret: string } | null,
  fail: { stt: false, llm: false, notionTaskCreate: 0 },
  authFailures: 0,
  nextMessageId: 100,
  telegramFile: Buffer.alloc(0) as Buffer,
};

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

/** Notion returns plain_text on every rich text item, so stored values must include it. */
function withPlainText(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withPlainText);
  if (value === null || typeof value !== 'object') return value;
  const object = value as Json;
  const mapped = Object.fromEntries(Object.entries(object).map(([k, v]) => [k, withPlainText(v)]));
  const text = object.text as { content?: string } | undefined;
  return text?.content === undefined ? mapped : { ...mapped, plain_text: text.content };
}

const plainTextOf = (items: unknown) =>
  ((items as { plain_text?: string }[] | undefined) ?? []).map((i) => i.plain_text ?? '').join('');

function matches(page: Page, filter: Json | undefined): boolean {
  if (!filter) return true;
  if (filter.and) return (filter.and as Json[]).every((part) => matches(page, part));
  const property = page.properties[filter.property as string] as Json | undefined;
  if (filter.rich_text) {
    return plainTextOf(property?.rich_text) === (filter.rich_text as Json).equals;
  }
  if (filter.title) return plainTextOf(property?.title) === (filter.title as Json).equals;
  if (filter.select) {
    const name = (property?.select as { name?: string } | null)?.name;
    return name !== (filter.select as Json).does_not_equal;
  }
  if (filter.date) {
    const start = (property?.date as { start?: string } | null)?.start;
    return start !== undefined && start <= ((filter.date as Json).on_or_before as string);
  }
  throw new Error('Unsupported filter');
}

const compact = (id: string) => id.replaceAll('-', '');
const findPage = (id: string) => state.pages.find((page) => compact(page.id) === compact(id));

function createPage(body: Json): Page {
  const id = randomUUID();
  const page: Page = {
    id,
    object: 'page',
    url: `https://notion.mock/${compact(id)}`,
    dataSourceId: (body.parent as { data_source_id: string }).data_source_id,
    properties: withPlainText(body.properties) as Json,
    children: [],
  };
  state.pages.push(page);
  return page;
}

const NOTION_VERSION = '2026-03-11';

function handleNotion(
  method: string,
  path: string,
  body: Json,
  authorization: string,
): [number, unknown] {
  if (!authorization.startsWith('Bearer test-notion-token')) {
    state.authFailures += 1;
    return [401, { message: 'unauthorized' }];
  }
  const query = /^\/v1\/data_sources\/([^/]+)\/query$/.exec(path);
  if (query) {
    const results = state.pages.filter(
      (page) => page.dataSourceId === query[1] && matches(page, body.filter as Json | undefined),
    );
    return [200, { object: 'list', results, has_more: false, next_cursor: null }];
  }
  if (path === '/v1/pages' && method === 'POST') {
    const isTask = (body.properties as Json)['Task key'] !== undefined;
    if (isTask && state.fail.notionTaskCreate > 0) {
      state.fail.notionTaskCreate -= 1;
      return [400, { message: 'mock task failure' }];
    }
    return [200, createPage(body)];
  }
  const children = /^\/v1\/blocks\/([^/]+)\/children$/.exec(path);
  if (children) {
    findPage(children[1] as string)?.children.push(...(body.children as unknown[]));
    return [200, { object: 'list', results: [] }];
  }
  const pageMatch = /^\/v1\/pages\/([^/]+)$/.exec(path);
  const page = pageMatch ? findPage(pageMatch[1] as string) : undefined;
  if (!page) return [404, { message: 'not found' }];
  if (method === 'PATCH') {
    Object.assign(page.properties, withPlainText(body.properties));
  }
  return [200, page];
}

function handleTelegram(path: string, body: Json, response: ServerResponse): void {
  const file = /^\/file\/bot[^/]+\//.test(path);
  if (file) {
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.end(state.telegramFile);
    return;
  }
  const method = path.split('/').pop() ?? '';
  state.telegram.push({ method, body });
  if (method === 'setWebhook') {
    state.webhook = { url: body.url as string, secret: body.secret_token as string };
    send(response, 200, { ok: true, result: true });
  } else if (method === 'getWebhookInfo') {
    send(response, 200, { ok: true, result: { url: state.webhook?.url ?? '' } });
  } else if (method === 'getFile') {
    send(response, 200, { ok: true, result: { file_path: 'voice/file.ogg' } });
  } else if (method === 'sendMessage') {
    state.nextMessageId += 1;
    send(response, 200, { ok: true, result: { message_id: state.nextMessageId } });
  } else {
    send(response, 200, { ok: true, result: true });
  }
}

function handleOpenAi(path: string, response: ServerResponse): void {
  if (path.endsWith('/audio/transcriptions')) {
    if (state.fail.stt) return send(response, 400, { error: { message: 'mock stt failure' } });
    return send(response, 200, {
      text: TRANSCRIPT_LINES.join(' '),
      language: 'ukrainian',
      duration: 15,
      segments: TRANSCRIPT_LINES.map((text, index) => ({
        id: index,
        start: index * 5,
        end: index * 5 + 5,
        text,
        tokens: [],
        seek: 0,
      })),
    });
  }
  if (state.fail.llm) return send(response, 400, { error: { message: 'mock llm failure' } });
  const extraction = {
    summary: 'Обговорили реліз і договір.',
    decisions: ['Реліз іде цього тижня'],
    actionItems: DRAFT_ITEMS,
    openQuestions: [],
    risks: ['Мало часу на тестування'],
  };
  return send(response, 200, {
    id: 'resp_mock',
    object: 'response',
    model: 'mock-llm',
    status: 'completed',
    usage: { input_tokens: 100, output_tokens: 50 },
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify(extraction), annotations: [] }],
      },
    ],
  });
}

async function handleControl(path: string, body: Json, response: ServerResponse) {
  if (path === '/__test/state') return send(response, 200, state);
  if (path === '/__test/fail') {
    Object.assign(state.fail, body);
    return send(response, 200, state.fail);
  }
  if (path === '/__test/seed-page') return send(response, 200, createPage(body));
  if (path === '/__test/clear-telegram') {
    state.telegram = [];
    return send(response, 200, {});
  }
  if (path === '/__test/deliver') {
    if (!state.webhook) return send(response, 409, { error: 'no webhook registered' });
    const delivered = await fetch(state.webhook.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': state.webhook.secret,
      },
      body: JSON.stringify(body),
    });
    return send(response, 200, { status: delivered.status });
  }
  return send(response, 404, {});
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', 'http://mock');
    const path = url.pathname;
    const raw = await readBody(request);
    const isJson = (request.headers['content-type'] ?? '').includes('json');
    const body = (isJson && raw.length > 0 ? JSON.parse(raw.toString()) : {}) as Json;

    if (path === '/health') return send(response, 200, { ok: true });
    if (path === '/__test/telegram-file') {
      state.telegramFile = raw;
      return send(response, 200, {});
    }
    if (path.startsWith('/__test/')) return handleControl(path, body, response);
    if (path.startsWith('/notion/')) {
      // Older API versions have no data sources, and real Notion rejects those URLs.
      if (request.headers['notion-version'] !== NOTION_VERSION) {
        return send(response, 400, {
          code: 'invalid_request_url',
          message: 'Invalid request URL.',
        });
      }
      const [status, result] = handleNotion(
        request.method ?? 'GET',
        path.slice('/notion'.length),
        body,
        request.headers.authorization ?? '',
      );
      return send(response, status, result);
    }
    if (path.startsWith('/telegram/')) {
      return handleTelegram(path.slice('/telegram'.length), body, response);
    }
    if (path.startsWith('/openai/')) return handleOpenAi(path, response);
    return send(response, 404, { error: 'unknown route' });
  })().catch((error: unknown) => send(response, 500, { error: String(error) }));
});

// The test runner blocks while the CLI runs, so its idle connections must outlive that wait.
server.keepAliveTimeout = 300_000;
server.listen(4010, '0.0.0.0');
