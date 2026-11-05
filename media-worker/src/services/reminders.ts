import type { Translate } from './messages.js';
import {
  readDate,
  readRelationId,
  readSelect,
  readTitle,
  type NotionPage,
} from './notion-format.js';
import type { DirectoryEntry } from './people.js';

const TELEGRAM_TEXT_LIMIT = 4096;
const MS_PER_DAY = 86_400_000;

interface DueTask {
  title: string;
  url: string;
  due: string;
  overdue: boolean;
  ownerName: string | null;
  ownerChatId: string | null;
}

function nextDay(isoDate: string): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + MS_PER_DAY).toISOString().slice(0, 10);
}

function selectDueTasks(
  pages: readonly NotionPage[],
  directory: readonly DirectoryEntry[],
  today: string,
): DueTask[] {
  const tomorrow = nextDay(today);
  return pages.flatMap((page) => {
    const due = readDate(page.properties['Due date']);
    if (!due || readSelect(page.properties.Status) === 'Done') return [];
    if (due >= today && due !== tomorrow) return [];
    const person = directory.find(
      (entry) => entry.pageId === readRelationId(page.properties.Owner),
    );
    return [
      {
        title: readTitle(page.properties.Title),
        url: page.url ?? '',
        due,
        overdue: due < today,
        ownerName: person?.name ?? null,
        ownerChatId: person?.telegramChatId ?? null,
      },
    ];
  });
}

const fit = (text: string) =>
  text.length <= TELEGRAM_TEXT_LIMIT ? text : `${text.slice(0, TELEGRAM_TEXT_LIMIT - 1)}…`;

function taskLine(task: DueTask, t: Translate): string {
  const label = task.overdue ? t('overdue') : t('dueTomorrow');
  return `• ${task.title} (${task.due}, ${label})\n${task.url}`;
}

/**
 * Builds one message per owner with a known chat and a single digest for the manager.
 * Each task appears at most once per owner, and the workflow's daily claim limits runs to one.
 */
export function renderReminders(
  pages: readonly NotionPage[],
  directory: readonly DirectoryEntry[],
  today: string,
  t: Translate,
) {
  const tasks = selectDueTasks(pages, directory, today);
  const byChat = new Map<string, DueTask[]>();
  for (const task of tasks) {
    if (!task.ownerChatId) continue;
    byChat.set(task.ownerChatId, [...(byChat.get(task.ownerChatId) ?? []), task]);
  }
  const personal = [...byChat].map(([chatId, owned]) => ({
    chatId,
    text: fit([t('reminderHeading'), ...owned.map((task) => taskLine(task, t))].join('\n')),
  }));

  const digestLines = tasks.map((task) => {
    const owner = task.ownerName ?? t('noOwner');
    return `${taskLine(task, t)}\n👤 ${owner}`;
  });
  const digest =
    tasks.length > 0 ? fit([t('digestHeading', { today }), ...digestLines].join('\n')) : null;

  return { personal, digest, taskCount: tasks.length };
}
