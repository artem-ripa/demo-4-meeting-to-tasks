import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../src/schemas/extraction.js';
import { redactErrorMessage, renderErrorReport } from '../../src/services/errors-report.js';
import { createTranslator } from '../../src/services/messages.js';
import {
  meetingBlocks,
  readDate,
  readRelationId,
  readRichText,
  readSelect,
  toRichText,
  type NotionPage,
} from '../../src/services/notion-format.js';
import { parsePeople } from '../../src/services/people.js';
import { renderReminders } from '../../src/services/reminders.js';
import {
  applyReviewAction,
  buildCallbackData,
  createDraft,
  finishReview,
  parseCallbackData,
  renderReview,
  startReview,
} from '../../src/services/review.js';
import { classifyUpdate } from '../../src/services/telegram.js';

const t = createTranslator('uk');
const MEETING_ID = '12345678-1234-1234-1234-1234567890ab';
const COMPACT_ID = '123456781234123412341234567890ab';

const actionItem = (overrides: Partial<ActionItem> = {}): ActionItem => ({
  title: 'Підготувати звіт',
  description: 'Квартальний звіт',
  owner: 'Taras Melnychuk',
  ownerConfidence: 0.9,
  dueDate: '2026-11-06',
  priority: 'medium',
  sourceQuote: 'Тарас підготує звіт',
  timestamp: 10,
  needsReview: false,
  reviewReasons: [],
  ...overrides,
});

const plain = (text: string) => [{ plain_text: text }];

function meetingPage(items: ActionItem[], status = 'Pending review'): NotionPage {
  return {
    id: MEETING_ID,
    url: 'https://notion.example/meeting',
    properties: {
      Title: { title: plain('Планерка') },
      Summary: { rich_text: plain('Обговорили реліз.') },
      Status: { select: { name: status } },
      'Draft JSON': { rich_text: plain(JSON.stringify(createDraft(items))) },
    },
  };
}

const directory = [
  { pageId: 'person-1', name: 'Taras Melnychuk', telegramChatId: '555' },
  { pageId: 'person-2', name: 'Mark Dolan', telegramChatId: null },
];

const review = {
  id: MEETING_ID,
  url: 'https://notion.example/m',
  title: 'Планерка',
  summary: 'Підсумок.',
};

const apply = (data: string, items: ActionItem[], status?: string) =>
  applyReviewAction(
    {
      callback: parseCallbackData(data) as NonNullable<ReturnType<typeof parseCallbackData>>,
      meetingPage: meetingPage(items, status),
      directory,
    },
    t,
  );

describe('callback data', () => {
  it('stays within the 64-byte Telegram limit even for large indexes', () => {
    const data = buildCallbackData('t', MEETING_ID, 999);
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  });

  it('round-trips every action', () => {
    expect(parseCallbackData(buildCallbackData('all', MEETING_ID))).toEqual({
      action: 'all',
      meetingId: COMPACT_ID,
      index: null,
    });
    expect(parseCallbackData(buildCallbackData('t', MEETING_ID, 12))).toEqual({
      action: 't',
      meetingId: COMPACT_ID,
      index: 12,
    });
  });

  it.each([
    ['garbage'],
    ['rv:drop:' + COMPACT_ID],
    ['rv:t:' + COMPACT_ID],
    ['rv:all:' + COMPACT_ID + ':3'],
    ['rv:all:not-hex'],
  ])('rejects %s', (data) => {
    expect(parseCallbackData(data)).toBeNull();
  });
});

describe('review rendering', () => {
  it('lists tasks with owner, deadline, marks and action buttons', () => {
    const draft = createDraft([actionItem(), actionItem({ needsReview: true, owner: null })]);
    const { text, reply_markup: markup } = renderReview(review, draft, t);
    expect(text).toContain('1. ✅ Підготувати звіт');
    expect(text).toContain('2. ⬜ ⚠️ Підготувати звіт');
    expect(text).toContain('👤 Taras Melnychuk · 📅 2026-11-06');
    expect(text).toContain('без відповідального');
    const labels = markup.inline_keyboard.flat().map((button) => button.text);
    expect(labels).toEqual(
      expect.arrayContaining(['✅ 1', '⬜ 2', '✅ Створити всі', '❌ Скасувати']),
    );
  });

  it('starts items flagged for review deselected', () => {
    const draft = createDraft([actionItem({ needsReview: true })]);
    expect(draft.items[0]?.selected).toBe(false);
  });

  it('never exceeds the Telegram length limit and links the full list', () => {
    const items = Array.from({ length: 200 }, (_, i) =>
      actionItem({ title: `Задача номер ${i} ${'x'.repeat(200)}` }),
    );
    const { text, reply_markup: markup } = renderReview(
      { ...review, summary: 'S'.repeat(5000) },
      createDraft(items),
      t,
    );
    expect(text.length).toBeLessThanOrEqual(4096);
    expect(text).toContain(review.url);
    expect(markup.inline_keyboard.flat().length).toBeLessThanOrEqual(100);
    for (const button of markup.inline_keyboard.flat()) {
      expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
    }
  });

  it('offers only cancel when no tasks were found', () => {
    const { text, reply_markup: markup } = renderReview(review, createDraft([]), t);
    expect(text).toContain('Задач не знайдено');
    expect(markup.inline_keyboard.flat().map((button) => button.text)).toEqual(['❌ Скасувати']);
  });

  it('renders in English when configured', () => {
    const { text } = renderReview(review, createDraft([actionItem()]), createTranslator('en'));
    expect(text).toContain('Tasks (1 of 1 selected):');
  });
});

describe('startReview', () => {
  it('prepares the Notion update, page body and review message', () => {
    const result = startReview(
      {
        meeting: { id: MEETING_ID, url: 'u', title: 'Планерка' },
        extraction: {
          summary: 'Підсумок',
          decisions: ['Рішення'],
          actionItems: [actionItem()],
          openQuestions: [],
          risks: ['Ризик'],
        },
        costUsd: 0.12,
        promptVersion: 'extract.v1',
      },
      t,
    );
    expect(result.meetingProperties.Status).toEqual({ select: { name: 'Pending review' } });
    expect(result.meetingProperties['Cost USD']).toEqual({ number: 0.12 });
    expect(result.children.map((block) => block.type)).toEqual([
      'paragraph',
      'heading_2',
      'bulleted_list_item',
      'heading_2',
      'bulleted_list_item',
    ]);
    expect(result.review.text).toContain('Планерка');
  });
});

describe('applyReviewAction', () => {
  const all = `rv:all:${COMPACT_ID}`;
  const ok = `rv:ok:${COMPACT_ID}`;
  const no = `rv:no:${COMPACT_ID}`;
  const toggle = (index: number) => `rv:t:${COMPACT_ID}:${index}`;

  it('toggles one item and stores the new draft', () => {
    const outcome = apply(toggle(0), [actionItem(), actionItem()]);
    expect(outcome.kind).toBe('toggle');
    if (outcome.kind !== 'toggle') return;
    const stored = outcome.meetingProperties['Draft JSON'] as Parameters<typeof readRichText>[0];
    const text = (stored as { rich_text: { text: { content: string } }[] }).rich_text
      .map((item) => item.text.content)
      .join('');
    const draft = JSON.parse(text) as { items: { selected: boolean }[] };
    expect(draft.items.map((item) => item.selected)).toEqual([false, true]);
    expect(outcome.review.text).toContain('1. ⬜');
  });

  it('ignores a toggle for an item that does not exist', () => {
    expect(apply(toggle(9), [actionItem()]).kind).toBe('noop');
  });

  it('creates all items, including flagged ones, on "all"', () => {
    const outcome = apply(all, [actionItem(), actionItem({ needsReview: true })]);
    expect(outcome.kind === 'confirm' && outcome.tasks.length).toBe(2);
  });

  it('creates only selected items on confirm', () => {
    const outcome = apply(ok, [actionItem(), actionItem({ needsReview: true })]);
    expect(outcome.kind === 'confirm' && outcome.tasks.length).toBe(1);
  });

  it('asks for a selection when nothing is selected', () => {
    expect(apply(ok, [actionItem({ needsReview: true })])).toEqual({
      kind: 'noop',
      toast: 'Оберіть хоча б одну задачу',
    });
  });

  it('builds tasks with relations to the meeting and the owner, and a stable key', () => {
    const outcome = apply(all, [actionItem(), actionItem({ owner: null, dueDate: null })]);
    if (outcome.kind !== 'confirm') throw new Error('expected confirm');
    const [first, second] = outcome.tasks;
    expect(first?.taskKey).toBe(`${COMPACT_ID}:0`);
    expect(first?.properties.Owner).toEqual({ relation: [{ id: 'person-1' }] });
    expect(first?.properties.Meeting).toEqual({ relation: [{ id: MEETING_ID }] });
    expect(second?.properties.Owner).toEqual({ relation: [] });
    expect(second?.properties['Due date']).toEqual({ date: null });
    expect(outcome.claimKey).toBe(`review:${COMPACT_ID}`);
  });

  it('cancels the meeting', () => {
    const outcome = apply(no, [actionItem()]);
    expect(outcome).toMatchObject({
      kind: 'cancel',
      meetingProperties: { Status: { select: { name: 'Cancelled' } } },
    });
  });

  it.each(['Done', 'Cancelled', 'Failed', 'Processing'])(
    'treats any press as stale once the meeting is %s',
    (status) => {
      expect(apply(all, [actionItem()], status).kind).toBe('stale');
    },
  );
});

describe('finishReview', () => {
  const created = [
    { taskKey: `${COMPACT_ID}:1`, id: 'task-2', url: 'https://notion.example/t2' },
    { taskKey: `${COMPACT_ID}:0`, id: 'task-1', url: 'https://notion.example/t1' },
  ];
  const items = [
    actionItem({ title: 'Перша' }),
    actionItem({ title: 'Друга', owner: 'Mark Dolan' }),
  ];

  it('marks the meeting done and lists tasks in draft order with links', () => {
    const result = finishReview({ meetingPage: meetingPage(items), created, directory }, t);
    expect(result.meetingProperties.Status).toEqual({ select: { name: 'Done' } });
    expect(result.text).toContain('Створено задач: 2');
    expect(result.text.indexOf('Перша')).toBeLessThan(result.text.indexOf('Друга'));
    expect(result.text).toContain('https://notion.example/t2');
  });

  it('notifies only owners whose chat ID is known', () => {
    const { ownerNotifications } = finishReview(
      { meetingPage: meetingPage(items), created, directory },
      t,
    );
    expect(ownerNotifications).toHaveLength(1);
    expect(ownerNotifications[0]?.chatId).toBe('555');
    expect(ownerNotifications[0]?.text).toContain('Перша');
  });

  it('never exceeds the Telegram limit', () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      actionItem({ title: `${i} ${'x'.repeat(80)}` }),
    );
    const tasks = many.map((_, i) => ({
      taskKey: `${COMPACT_ID}:${i}`,
      id: `t${i}`,
      url: `https://notion.example/${'y'.repeat(60)}`,
    }));
    const { text } = finishReview({ meetingPage: meetingPage(many), created: tasks, directory }, t);
    expect(text.length).toBeLessThanOrEqual(4096);
  });
});

describe('notion format', () => {
  it('splits long text under the rich text limit without loss', () => {
    const text = 'a'.repeat(4500);
    const items = toRichText(text);
    expect(items).toHaveLength(3);
    for (const item of items) expect(item.text.content.length).toBeLessThanOrEqual(2000);
    expect(items.map((item) => item.text.content).join('')).toBe(text);
  });

  it('does not split an emoji across items', () => {
    const items = toRichText(`${'a'.repeat(1999)}😀b`);
    expect(items[0]?.text.content).toHaveLength(1999);
    expect(items[1]?.text.content).toBe('😀b');
  });

  it('returns nothing for empty text and caps items at 100', () => {
    expect(toRichText('')).toEqual([]);
    expect(toRichText('a'.repeat(300_000))).toHaveLength(100);
  });

  it('skips empty sections and caps blocks per request', () => {
    expect(meetingBlocks('s', [{ title: 'Empty', items: [] }])).toHaveLength(1);
    const items = Array.from({ length: 150 }, (_, i) => `item ${i}`);
    expect(meetingBlocks('s', [{ title: 'Many', items }])).toHaveLength(100);
  });

  it('reads values and tolerates missing properties', () => {
    expect(readRichText({ rich_text: plain('a') })).toBe('a');
    expect(readRichText(undefined)).toBe('');
    expect(readSelect({ select: null })).toBeNull();
    expect(readDate({ date: { start: '2026-11-05T10:00:00Z' } })).toBe('2026-11-05');
    expect(readDate({ date: null })).toBeNull();
    expect(readRelationId({ relation: [] })).toBeNull();
    expect(readRelationId({ relation: [{ id: 'x' }] })).toBe('x');
  });
});

describe('parsePeople', () => {
  it('maps pages to participants and a directory, skipping blank names', () => {
    const pages: NotionPage[] = [
      {
        id: 'p1',
        properties: {
          Name: { title: plain('Olena Hrytsak') },
          Aliases: { rich_text: plain('Олена, Лєна , ') },
          'Telegram chat ID': { rich_text: plain(' 123 ') },
        },
      },
      { id: 'p2', properties: { Name: { title: plain('Mark Dolan') } } },
      { id: 'p3', properties: { Name: { title: [] } } },
    ];
    expect(parsePeople(pages)).toEqual({
      participants: [
        { name: 'Olena Hrytsak', aliases: ['Олена', 'Лєна'] },
        { name: 'Mark Dolan', aliases: [] },
      ],
      directory: [
        { pageId: 'p1', name: 'Olena Hrytsak', telegramChatId: '123' },
        { pageId: 'p2', name: 'Mark Dolan', telegramChatId: null },
      ],
    });
  });
});

describe('classifyUpdate', () => {
  const allowed = '100, 200';
  const message = (extra: object, chatId = 100) => ({
    message: { date: 1_793_880_000, chat: { id: chatId }, from: { first_name: 'Test' }, ...extra },
  });

  it('ignores chats outside the whitelist, for messages and buttons', () => {
    expect(classifyUpdate(message({ voice: { file_id: 'f' } }, 999), allowed)).toEqual({
      kind: 'ignored',
    });
    const callback = {
      callback_query: {
        id: 'c',
        data: 'rv:x',
        message: { message_id: 1, chat: { id: 999 } },
      },
    };
    expect(classifyUpdate(callback, allowed)).toEqual({ kind: 'ignored' });
  });

  it('turns a voice message into a normalized envelope', () => {
    const result = classifyUpdate(message({ voice: { file_id: 'f', file_size: 1000 } }), allowed);
    expect(result).toMatchObject({
      kind: 'file',
      fileId: 'f',
      envelope: {
        source: 'telegram',
        fileName: 'voice.ogg',
        mimeType: 'audio/ogg',
        title: 'voice.ogg',
        submittedBy: 'Test',
        replyChatId: '100',
      },
    });
  });

  it('uses the caption as the title', () => {
    const result = classifyUpdate(
      message({ audio: { file_id: 'f', file_name: 'a.mp3' }, caption: ' Планерка ' }),
      allowed,
    );
    expect(result).toMatchObject({ envelope: { title: 'Планерка', fileName: 'a.mp3' } });
  });

  it.each([['video'], ['video_note']])('accepts %s', (field) => {
    expect(classifyUpdate(message({ [field]: { file_id: 'f' } }), allowed).kind).toBe('file');
  });

  it('refuses files above the download limit with a dedicated reply', () => {
    const big = { file_id: 'f', file_size: 21 * 1024 * 1024 };
    expect(classifyUpdate(message({ video: big }), allowed).kind).toBe('tooLarge');
  });

  it('accepts media documents and rejects others', () => {
    const audio = { file_id: 'f', mime_type: 'audio/wav', file_name: 'a.wav' };
    expect(classifyUpdate(message({ document: audio }), allowed).kind).toBe('file');
    const pdf = { file_id: 'f', mime_type: 'application/pdf' };
    expect(classifyUpdate(message({ document: pdf }), allowed).kind).toBe('unsupported');
  });

  it('answers plain text with help', () => {
    expect(classifyUpdate(message({}), allowed).kind).toBe('help');
  });

  it('routes buttons with what the review needs', () => {
    const update = {
      callback_query: {
        id: 'cq',
        data: 'rv:no:x',
        message: { message_id: 7, chat: { id: 200 } },
      },
    };
    expect(classifyUpdate(update, allowed)).toEqual({
      kind: 'callback',
      chatId: '200',
      callbackQueryId: 'cq',
      callbackData: 'rv:no:x',
      messageId: 7,
    });
  });

  it('ignores empty updates and buttons without data', () => {
    expect(classifyUpdate({}, allowed)).toEqual({ kind: 'ignored' });
    expect(classifyUpdate({ callback_query: { id: 'c' } }, allowed)).toEqual({ kind: 'ignored' });
  });
});

describe('renderReminders', () => {
  const task = (title: string, due: string | null, owner: string | null, status = 'To do') => ({
    id: title,
    url: `https://notion.example/${title}`,
    properties: {
      Title: { title: plain(title) },
      'Due date': { date: due ? { start: due } : null },
      Status: { select: { name: status } },
      Owner: { relation: owner ? [{ id: owner }] : [] },
    },
  });
  const today = '2026-11-05';

  it('selects tomorrow and overdue only, skipping done and undated tasks', () => {
    const { taskCount, digest } = renderReminders(
      [
        task('Tomorrow', '2026-11-06', 'person-1'),
        task('Overdue', '2026-11-01', 'person-1'),
        task('Today', '2026-11-05', 'person-1'),
        task('Later', '2026-11-20', 'person-1'),
        task('Finished', '2026-11-01', 'person-1', 'Done'),
        task('Undated', null, 'person-1'),
      ],
      directory,
      today,
      t,
    );
    expect(taskCount).toBe(2);
    expect(digest).toContain('Tomorrow');
    expect(digest).toContain('Overdue');
    expect(digest).not.toContain('Later');
    expect(digest).not.toContain('Today');
  });

  it('sends one message per owner and puts everyone in the digest', () => {
    const { personal, digest } = renderReminders(
      [
        task('A', '2026-11-06', 'person-1'),
        task('B', '2026-11-01', 'person-1'),
        task('C', '2026-11-06', 'person-2'),
        task('D', '2026-11-06', null),
      ],
      directory,
      today,
      t,
    );
    expect(personal).toHaveLength(1);
    expect(personal[0]?.chatId).toBe('555');
    expect(personal[0]?.text).toContain('прострочено');
    expect(digest).toContain('Mark Dolan');
    expect(digest).toContain('без відповідального');
  });

  it('sends nothing when no task is due', () => {
    expect(renderReminders([], directory, today, t)).toEqual({
      personal: [],
      digest: null,
      taskCount: 0,
    });
  });

  it('keeps messages within the Telegram limit', () => {
    const pages = Array.from({ length: 100 }, (_, i) =>
      task(`Task ${i} ${'x'.repeat(100)}`, '2026-11-06', 'person-1'),
    );
    const { personal, digest } = renderReminders(pages, directory, today, t);
    expect(personal[0]?.text.length).toBeLessThanOrEqual(4096);
    expect(digest?.length).toBeLessThanOrEqual(4096);
  });
});

describe('error report', () => {
  it('removes tokens, keys, emails and long numbers', () => {
    const message =
      'POST https://api.telegram.org/bot123456789:AAFabcdefghijklmnopqrstuvwxyz012345/send ' +
      'key sk-abcdefghijklmnop Bearer abc.def user@example.com chat 987654321';
    const cleaned = redactErrorMessage(message);
    expect(cleaned).not.toMatch(/AAFabc|sk-abc|abc\.def|user@example|987654321/);
  });

  it('truncates long errors and formats the alert', () => {
    const report = renderErrorReport({
      workflowName: 'process-meeting',
      nodeName: 'Transcribe',
      executionId: '42',
      errorMessage: 'e'.repeat(1000),
    });
    expect(report).toContain('Workflow: process-meeting');
    expect(report).toContain('Node: Transcribe');
    expect(report).toContain('Execution: 42');
    expect(report.length).toBeLessThan(420);
  });
});

describe('translator', () => {
  it('fills parameters and leaves unknown placeholders visible', () => {
    expect(createTranslator('en')('duplicate', { url: 'u' })).toContain(': u');
    expect(createTranslator('en')('duplicate')).toContain('{url}');
  });

  it('has the same keys in both languages through typed access', () => {
    expect(createTranslator('uk')('overdue')).toBe('прострочено');
    expect(createTranslator('en')('overdue')).toBe('overdue');
  });
});
