import type { Participant } from '../schemas/extraction.js';
import { readRichText, readTitle, type NotionPage } from './notion-format.js';

export interface DirectoryEntry {
  pageId: string;
  name: string;
  telegramChatId: string | null;
}

export function parsePeople(pages: readonly NotionPage[]): {
  participants: Participant[];
  directory: DirectoryEntry[];
} {
  const people = pages
    .map((page) => ({
      pageId: page.id,
      name: readTitle(page.properties.Name).trim(),
      aliases: readRichText(page.properties.Aliases)
        .split(',')
        .map((alias) => alias.trim())
        .filter(Boolean),
      telegramChatId: readRichText(page.properties['Telegram chat ID']).trim() || null,
    }))
    .filter((person) => person.name !== '');
  return {
    participants: people.map(({ name, aliases }) => ({ name, aliases })),
    directory: people.map(({ pageId, name, telegramChatId }) => ({ pageId, name, telegramChatId })),
  };
}
