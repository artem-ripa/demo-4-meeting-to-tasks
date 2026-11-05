import { z } from 'zod';
import { actionItemSchema, type ActionItem, type Extraction } from '../schemas/extraction.js';
import type { Translate } from './messages.js';
import {
  meetingBlocks,
  readRichText,
  readSelect,
  readTitle,
  richTextProperty,
  selectProperty,
  titleProperty,
  type NotionPage,
} from './notion-format.js';
import type { DirectoryEntry } from './people.js';

const TELEGRAM_TEXT_LIMIT = 4096;
const MAX_BUTTONS_PER_ROW = 4;
/** Telegram accepts 100 buttons per keyboard; a few are reserved for the action row. */
const MAX_TOGGLE_BUTTONS = 90;
const TITLE_DISPLAY_LIMIT = 90;

const draftItemSchema = actionItemSchema.extend({ selected: z.boolean() });

const draftSchema = z.object({ version: z.literal(1), items: z.array(draftItemSchema) });

export type Draft = z.infer<typeof draftSchema>;

export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface ReviewMessage {
  text: string;
  reply_markup: { inline_keyboard: InlineButton[][] };
}

export interface ReviewMeeting {
  id: string;
  url: string;
  title: string;
  summary: string;
}

/** Items flagged for review start deselected, so a warning takes a decision to accept. */
export function createDraft(items: readonly ActionItem[]): Draft {
  return { version: 1, items: items.map((item) => ({ ...item, selected: !item.needsReview })) };
}

export const compactId = (id: string) => id.replaceAll('-', '');

const CALLBACK_PATTERN = /^rv:(all|ok|no|t):([0-9a-f]{32})(?::(\d{1,3}))?$/;

export type ReviewAction = 'all' | 'ok' | 'no' | 't';

export interface ParsedCallback {
  action: ReviewAction;
  meetingId: string;
  index: number | null;
}

/** Callback data is capped at 64 bytes, so it holds a compact page ID rather than JSON. */
export function buildCallbackData(action: ReviewAction, meetingId: string, index?: number): string {
  const suffix = index === undefined ? '' : `:${index}`;
  return `rv:${action}:${compactId(meetingId)}${suffix}`;
}

export function parseCallbackData(data: string): ParsedCallback | null {
  const match = CALLBACK_PATTERN.exec(data);
  if (!match) return null;
  const action = match[1] as ReviewAction;
  const hasIndex = match[3] !== undefined;
  if ((action === 't') !== hasIndex) return null;
  return { action, meetingId: match[2] as string, index: hasIndex ? Number(match[3]) : null };
}

const shorten = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

function itemLines(item: Draft['items'][number], index: number, t: Translate): string {
  const mark = item.selected ? '✅' : '⬜';
  const warning = item.needsReview ? ' ⚠️' : '';
  const owner = item.owner ?? t('noOwner');
  const due = item.dueDate ?? t('noDueDate');
  const title = shorten(item.title, TITLE_DISPLAY_LIMIT);
  return `${index + 1}. ${mark}${warning} ${title}\n    👤 ${owner} · 📅 ${due} · ${item.priority}`;
}

function buildKeyboard(meetingId: string, draft: Draft, t: Translate): InlineButton[][] {
  const toggles = draft.items.slice(0, MAX_TOGGLE_BUTTONS).map((item, index) => ({
    text: `${item.selected ? '✅' : '⬜'} ${index + 1}`,
    callback_data: buildCallbackData('t', meetingId, index),
  }));
  const rows: InlineButton[][] = [];
  for (let start = 0; start < toggles.length; start += MAX_BUTTONS_PER_ROW) {
    rows.push(toggles.slice(start, start + MAX_BUTTONS_PER_ROW));
  }
  const cancel = { text: t('buttonCancel'), callback_data: buildCallbackData('no', meetingId) };
  if (draft.items.length === 0) return [[cancel]];
  rows.push([{ text: t('buttonAll'), callback_data: buildCallbackData('all', meetingId) }]);
  rows.push([
    { text: t('buttonConfirm'), callback_data: buildCallbackData('ok', meetingId) },
    cancel,
  ]);
  return rows;
}

/** One message, edited in place: oversized content is trimmed with a link to the full list. */
export function renderReview(meeting: ReviewMeeting, draft: Draft, t: Translate): ReviewMessage {
  const selected = draft.items.filter((item) => item.selected).length;
  const heading = t('reviewHeading', { title: meeting.title });
  const lines = draft.items.map((item, index) => itemLines(item, index, t));
  const tasksHeading =
    draft.items.length > 0
      ? t('reviewTasks', { selected, total: draft.items.length })
      : t('reviewNoTasks');
  const hasWarnings = draft.items.some((item) => item.needsReview);
  const footer = hasWarnings ? `\n\n${t('reviewFooter')}` : '';
  const truncated = `\n${t('reviewTruncated', { url: meeting.url })}`;

  // Tasks matter most, so the summary gives way first and task lines only after it.
  const fixedLength = heading.length + tasksHeading.length + footer.length + truncated.length + 6;
  let body = '';
  let wasCut = false;
  for (const line of lines) {
    if (fixedLength + body.length + line.length + 1 > TELEGRAM_TEXT_LIMIT) {
      wasCut = true;
      break;
    }
    body += `\n${line}`;
  }
  const room = TELEGRAM_TEXT_LIMIT - fixedLength - body.length;
  const summary = room > 1 ? shorten(meeting.summary, room) : '';
  const text = `${heading}\n\n${summary}\n\n${tasksHeading}${body}${wasCut ? truncated : ''}${footer}`;
  return { text, reply_markup: { inline_keyboard: buildKeyboard(meeting.id, draft, t) } };
}

export interface ReviewStartInput {
  meeting: { id: string; url: string; title: string };
  extraction: Extraction;
  costUsd: number | null;
  promptVersion: string;
}

const SECTION_TITLES = {
  decisions: 'Decisions',
  openQuestions: 'Open questions',
  risks: 'Risks',
};

/** Everything process-meeting writes after extraction, derived from one call. */
export function startReview(input: ReviewStartInput, t: Translate) {
  const { meeting, extraction, costUsd, promptVersion } = input;
  const draft = createDraft(extraction.actionItems);
  return {
    meetingProperties: {
      Status: selectProperty('Pending review'),
      Summary: richTextProperty(extraction.summary),
      'Cost USD': { number: costUsd },
      'Prompt version': richTextProperty(promptVersion),
      'Draft JSON': richTextProperty(JSON.stringify(draft)),
    },
    children: meetingBlocks(extraction.summary, [
      { title: SECTION_TITLES.decisions, items: extraction.decisions },
      { title: SECTION_TITLES.openQuestions, items: extraction.openQuestions },
      { title: SECTION_TITLES.risks, items: extraction.risks },
    ]),
    review: renderReview({ ...meeting, summary: extraction.summary }, draft, t),
  };
}

function readDraft(page: NotionPage): Draft {
  return draftSchema.parse(JSON.parse(readRichText(page.properties['Draft JSON']) || '{}'));
}

function readMeeting(page: NotionPage): ReviewMeeting {
  return {
    id: page.id,
    url: page.url ?? '',
    title: readTitle(page.properties.Title),
    summary: readRichText(page.properties.Summary),
  };
}

export type TaskKey = `${string}:${number}`;

const taskKeyFor = (meetingId: string, index: number): TaskKey =>
  `${compactId(meetingId)}:${index}`;

function taskProperties(
  item: Draft['items'][number],
  taskKey: string,
  meetingId: string,
  directory: readonly DirectoryEntry[],
) {
  const ownerPage = directory.find((person) => person.name === item.owner);
  return {
    Title: titleProperty(item.title),
    Description: richTextProperty(item.description),
    Owner: { relation: ownerPage ? [{ id: ownerPage.pageId }] : [] },
    'Due date': { date: item.dueDate ? { start: item.dueDate } : null },
    Priority: selectProperty(item.priority),
    Status: selectProperty('To do'),
    'Source quote': richTextProperty(item.sourceQuote),
    Timestamp: { number: item.timestamp },
    'Needs review': { checkbox: item.needsReview },
    'Task key': richTextProperty(taskKey),
    Meeting: { relation: [{ id: meetingId }] },
  };
}

export type ApplyOutcome =
  | { kind: 'stale' | 'noop'; toast: string }
  | {
      kind: 'toggle';
      toast: string;
      meetingId: string;
      meetingProperties: Record<string, unknown>;
      review: ReviewMessage;
    }
  | {
      kind: 'cancel';
      toast: string;
      meetingId: string;
      claimKey: string;
      meetingProperties: Record<string, unknown>;
      text: string;
    }
  | {
      kind: 'confirm';
      toast: string;
      meetingId: string;
      claimKey: string;
      tasks: { taskKey: string; properties: Record<string, unknown> }[];
    };

const claimKeyFor = (meetingId: string) => `review:${compactId(meetingId)}`;

export interface ApplyInput {
  callback: ParsedCallback;
  meetingPage: NotionPage;
  directory: readonly DirectoryEntry[];
}

/** Applies a button press to the draft. Performs no I/O, so it is safe to call repeatedly. */
export function applyReviewAction(input: ApplyInput, t: Translate): ApplyOutcome {
  const { callback, meetingPage, directory } = input;
  if (readSelect(meetingPage.properties.Status) !== 'Pending review') {
    return { kind: 'stale', toast: t('alreadyHandled') };
  }
  const meeting = readMeeting(meetingPage);
  const draft = readDraft(meetingPage);

  if (callback.action === 'no') {
    return {
      kind: 'cancel',
      toast: '',
      meetingId: meeting.id,
      claimKey: claimKeyFor(meeting.id),
      meetingProperties: { Status: selectProperty('Cancelled') },
      text: t('cancelled', { title: meeting.title }),
    };
  }

  if (callback.action === 't') {
    const index = callback.index ?? -1;
    if (!draft.items[index]) return { kind: 'noop', toast: '' };
    const items = draft.items.map((item, position) =>
      position === index ? { ...item, selected: !item.selected } : item,
    );
    const next: Draft = { ...draft, items };
    return {
      kind: 'toggle',
      toast: '',
      meetingId: meeting.id,
      meetingProperties: { 'Draft JSON': richTextProperty(JSON.stringify(next)) },
      review: renderReview(meeting, next, t),
    };
  }

  const chosen = draft.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => callback.action === 'all' || item.selected);
  if (chosen.length === 0) return { kind: 'noop', toast: t('nothingSelected') };
  return {
    kind: 'confirm',
    toast: '',
    meetingId: meeting.id,
    claimKey: claimKeyFor(meeting.id),
    tasks: chosen.map(({ item, index }) => {
      const taskKey = taskKeyFor(meeting.id, index);
      return { taskKey, properties: taskProperties(item, taskKey, meeting.id, directory) };
    }),
  };
}

export interface CreatedTask {
  taskKey: string;
  id: string;
  url: string;
}

export interface FinishInput {
  meetingPage: NotionPage;
  created: readonly CreatedTask[];
  directory: readonly DirectoryEntry[];
}

/** Produces the closing writes once the tasks exist: status, confirmation and owner notices. */
export function finishReview(input: FinishInput, t: Translate) {
  const { meetingPage, created, directory } = input;
  const meeting = readMeeting(meetingPage);
  const draft = readDraft(meetingPage);

  const results = created.flatMap((task) => {
    const index = Number(task.taskKey.split(':')[1]);
    const item = draft.items[index];
    return item ? [{ item, index, url: task.url }] : [];
  });
  results.sort((a, b) => a.index - b.index);

  const lines = results.map(
    ({ item, url }) => `• ${shorten(item.title, TITLE_DISPLAY_LIMIT)}\n${url}`,
  );
  const text = t('confirmed', {
    count: results.length,
    title: meeting.title,
    meetingUrl: meeting.url,
    lines: lines.join('\n'),
  });

  const ownerNotifications = results.flatMap(({ item, url }) => {
    const chatId = directory.find((person) => person.name === item.owner)?.telegramChatId;
    if (!chatId) return [];
    const due = item.dueDate ?? t('noDueDate');
    return [{ chatId, text: t('ownerAssigned', { title: item.title, due, url }) }];
  });

  return {
    meetingProperties: { Status: selectProperty('Done') },
    text: shorten(text, TELEGRAM_TEXT_LIMIT),
    ownerNotifications,
  };
}
