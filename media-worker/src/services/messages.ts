export type Language = 'uk' | 'en';

const catalog = {
  uk: {
    help: 'Надішліть голосове, аудіо або відео наради, і я перетворю його на задачі в Notion. Підпис до файлу стане назвою наради.',
    tooLarge:
      'Цей файл більший за 20 МБ, а боти Telegram не можуть завантажувати такі файли. Покладіть запис у папку Google Drive, і я оброблю його звідти.',
    unsupported: 'Цей файл не схожий на аудіо чи відео. Надішліть, будь ласка, запис наради.',
    processing: 'Отримав запис «{title}». Обробляю, це може зайняти кілька хвилин.',
    duplicate: 'Цей запис уже оброблено: {url}',
    inProgress: 'Цей запис уже обробляється. Огляд надійде сюди, щойно буде готовий.',
    processingFailed:
      'Не вдалося обробити запис «{title}». Адміністратора повідомлено, можна надіслати файл ще раз.',
    reviewFailed:
      'Не вдалося створити задачі. Адміністратора повідомлено, натисніть кнопку ще раз.',
    reviewHeading: '📋 {title}',
    reviewTasks: 'Задачі ({selected} з {total} вибрано):',
    reviewNoTasks: 'Задач не знайдено.',
    reviewFooter: '⚠️ означає, що задачу варто перевірити.',
    reviewTruncated: '… повний перелік у Notion: {url}',
    noOwner: 'без відповідального',
    noDueDate: 'без дедлайну',
    buttonAll: '✅ Створити всі',
    buttonConfirm: 'Підтвердити вибір',
    buttonCancel: '❌ Скасувати',
    nothingSelected: 'Оберіть хоча б одну задачу',
    alreadyHandled: 'Цю нараду вже оброблено',
    cancelled: '❌ Скасовано. Задачі не створено: {title}',
    confirmed: '✅ Створено задач: {count}. Нарада: {title}\n{meetingUrl}\n\n{lines}',
    ownerAssigned: '📌 Нова задача для вас: {title}\nДедлайн: {due}\n{url}',
    reminderHeading: '⏰ Нагадування про задачі:',
    digestHeading: '📊 Дайджест задач на {today}:',
    overdue: 'прострочено',
    dueTomorrow: 'завтра',
  },
  en: {
    help: 'Send me a voice message, audio or video of a meeting and I will turn it into Notion tasks. A file caption becomes the meeting title.',
    tooLarge:
      'This file is over 20 MB, which Telegram bots cannot download. Put the recording in the Google Drive folder and I will process it from there.',
    unsupported: 'This does not look like audio or video. Please send a meeting recording.',
    processing: 'Got the recording "{title}". Processing, this may take a few minutes.',
    duplicate: 'This recording has already been processed: {url}',
    inProgress:
      'This recording is already being processed. The review will arrive here when ready.',
    processingFailed:
      'Could not process the recording "{title}". The admin has been notified, and you can send the file again.',
    reviewFailed:
      'Could not create the tasks. The admin has been notified, please press the button again.',
    reviewHeading: '📋 {title}',
    reviewTasks: 'Tasks ({selected} of {total} selected):',
    reviewNoTasks: 'No tasks found.',
    reviewFooter: '⚠️ means the task should be checked.',
    reviewTruncated: '… full list in Notion: {url}',
    noOwner: 'no owner',
    noDueDate: 'no deadline',
    buttonAll: '✅ Create all',
    buttonConfirm: 'Confirm selection',
    buttonCancel: '❌ Cancel',
    nothingSelected: 'Select at least one task',
    alreadyHandled: 'This meeting has already been handled',
    cancelled: '❌ Cancelled. No tasks created: {title}',
    confirmed: '✅ Tasks created: {count}. Meeting: {title}\n{meetingUrl}\n\n{lines}',
    ownerAssigned: '📌 New task for you: {title}\nDue: {due}\n{url}',
    reminderHeading: '⏰ Task reminders:',
    digestHeading: '📊 Task digest for {today}:',
    overdue: 'overdue',
    dueTomorrow: 'tomorrow',
  },
} as const;

export type MessageKey = keyof (typeof catalog)['uk'];
export const MESSAGE_KEYS = Object.keys(catalog.uk) as [MessageKey, ...MessageKey[]];

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function createTranslator(language: Language): Translate {
  return (key, params = {}) =>
    catalog[language][key].replace(/\{(\w+)\}/g, (placeholder, name: string) =>
      String(params[name] ?? placeholder),
    );
}
