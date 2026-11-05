import { z } from 'zod';

/** Bot API limit for downloads through getFile. */
export const TELEGRAM_DOWNLOAD_LIMIT_BYTES = 20 * 1024 * 1024;

const fileSchema = z.object({
  file_id: z.string(),
  file_size: z.number().optional(),
  file_name: z.string().optional(),
  mime_type: z.string().optional(),
});

const chatSchema = z.object({ id: z.number() });

export const telegramUpdateSchema = z.object({
  message: z
    .object({
      date: z.number(),
      chat: chatSchema,
      from: z.object({ first_name: z.string().optional() }).optional(),
      caption: z.string().optional(),
      voice: fileSchema.optional(),
      audio: fileSchema.optional(),
      video: fileSchema.optional(),
      video_note: fileSchema.optional(),
      document: fileSchema.optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      data: z.string().optional(),
      message: z.object({ message_id: z.number(), chat: chatSchema }).optional(),
    })
    .optional(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

export type TelegramIntake =
  | { kind: 'ignored' }
  | { kind: 'help' | 'tooLarge' | 'unsupported'; chatId: string }
  | {
      kind: 'callback';
      chatId: string;
      callbackQueryId: string;
      callbackData: string;
      messageId: number;
    }
  | {
      kind: 'file';
      chatId: string;
      fileId: string;
      envelope: {
        source: 'telegram';
        fileName: string;
        mimeType: string;
        meetingDate: string;
        title: string;
        submittedBy: string;
        replyChatId: string;
      };
    };

const MEDIA_MIME = /^(audio|video)\//;

interface MediaFile {
  file: z.infer<typeof fileSchema>;
  defaultName: string;
  defaultMime: string;
}

type TelegramMessage = NonNullable<TelegramUpdate['message']>;

function findMedia(message: TelegramMessage): MediaFile | 'unsupported' | null {
  if (message.voice) {
    return { file: message.voice, defaultName: 'voice.ogg', defaultMime: 'audio/ogg' };
  }
  if (message.audio) {
    return { file: message.audio, defaultName: 'audio.mp3', defaultMime: 'audio/mpeg' };
  }
  if (message.video) {
    return { file: message.video, defaultName: 'video.mp4', defaultMime: 'video/mp4' };
  }
  if (message.video_note) {
    return { file: message.video_note, defaultName: 'video-note.mp4', defaultMime: 'video/mp4' };
  }
  if (message.document) {
    if (!MEDIA_MIME.test(message.document.mime_type ?? '')) return 'unsupported';
    return { file: message.document, defaultName: 'document', defaultMime: 'audio/mpeg' };
  }
  return null;
}

function intakeFromMessage(message: TelegramMessage): TelegramIntake {
  const chatId = String(message.chat.id);
  const media = findMedia(message);
  if (media === null) return { kind: 'help', chatId };
  if (media === 'unsupported') return { kind: 'unsupported', chatId };
  if ((media.file.file_size ?? 0) > TELEGRAM_DOWNLOAD_LIMIT_BYTES) {
    return { kind: 'tooLarge', chatId };
  }
  const meetingDate = new Date(message.date * 1000).toISOString();
  const fileName = media.file.file_name ?? media.defaultName;
  return {
    kind: 'file',
    chatId,
    fileId: media.file.file_id,
    envelope: {
      source: 'telegram',
      fileName,
      mimeType: media.file.mime_type ?? media.defaultMime,
      meetingDate,
      title: message.caption?.trim() || fileName,
      submittedBy: message.from?.first_name ?? 'Telegram user',
      replyChatId: chatId,
    },
  };
}

function intakeFromCallback(
  callback: NonNullable<TelegramUpdate['callback_query']>,
): TelegramIntake {
  if (!callback.data || !callback.message) return { kind: 'ignored' };
  return {
    kind: 'callback',
    chatId: String(callback.message.chat.id),
    callbackQueryId: callback.id,
    callbackData: callback.data,
    messageId: callback.message.message_id,
  };
}

export function parseAllowedChatIds(value: string): Set<string> {
  return new Set(
    value
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

/** Classifies an update. Anything from a chat outside the whitelist is dropped here. */
export function classifyUpdate(update: TelegramUpdate, allowedChatIds: string): TelegramIntake {
  const allowed = parseAllowedChatIds(allowedChatIds);
  let intake: TelegramIntake = { kind: 'ignored' };
  if (update.callback_query) intake = intakeFromCallback(update.callback_query);
  else if (update.message) intake = intakeFromMessage(update.message);
  if (intake.kind !== 'ignored' && !allowed.has(intake.chatId)) return { kind: 'ignored' };
  return intake;
}

/** For logs only: lets rejected senders be correlated without storing their chat ID. */
export function senderChatId(update: TelegramUpdate): string | null {
  const id = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
  return id === undefined ? null : String(id);
}
