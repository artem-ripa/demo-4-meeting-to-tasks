const RICH_TEXT_LIMIT = 2000;
const RICH_TEXT_ITEMS_LIMIT = 100;
const BLOCKS_PER_REQUEST = 100;

export interface RichTextItem {
  type: 'text';
  text: { content: string };
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

function splitByLimit(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + limit, text.length);
    // Never cut an emoji in half: Notion rejects an unpaired surrogate.
    if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

/** Notion allows 2000 characters per rich text item and 100 items per property. */
export function toRichText(text: string): RichTextItem[] {
  return splitByLimit(text, RICH_TEXT_LIMIT)
    .slice(0, RICH_TEXT_ITEMS_LIMIT)
    .map((content) => ({ type: 'text', text: { content } }));
}

export const richTextProperty = (text: string) => ({ rich_text: toRichText(text) });
export const titleProperty = (text: string) => ({ title: toRichText(text).slice(0, 1) });
export const selectProperty = (name: string) => ({ select: { name } });

interface NotionTextValue {
  plain_text?: string;
}

export type NotionProperty = Record<string, unknown> | undefined;

export interface NotionPage {
  id: string;
  url?: string | undefined;
  properties: Record<string, NotionProperty>;
}

function plainText(items: unknown): string {
  if (!Array.isArray(items)) return '';
  return (items as NotionTextValue[]).map((item) => item.plain_text ?? '').join('');
}

export const readRichText = (property: NotionProperty) => plainText(property?.rich_text);
export const readTitle = (property: NotionProperty) => plainText(property?.title);

export function readSelect(property: NotionProperty): string | null {
  const value = property?.select as { name?: string } | null | undefined;
  return value?.name ?? null;
}

export function readDate(property: NotionProperty): string | null {
  const value = property?.date as { start?: string } | null | undefined;
  return value?.start?.slice(0, 10) ?? null;
}

export function readRelationId(property: NotionProperty): string | null {
  const value = property?.relation as { id: string }[] | undefined;
  return value?.[0]?.id ?? null;
}

export interface NotionBlock {
  object: 'block';
  type: string;
  [content: string]: unknown;
}

const heading = (text: string): NotionBlock => ({
  object: 'block',
  type: 'heading_2',
  heading_2: { rich_text: toRichText(text) },
});

const paragraph = (text: string): NotionBlock => ({
  object: 'block',
  type: 'paragraph',
  paragraph: { rich_text: toRichText(text) },
});

const bullet = (text: string): NotionBlock => ({
  object: 'block',
  type: 'bulleted_list_item',
  bulleted_list_item: { rich_text: toRichText(text) },
});

export interface MeetingSection {
  title: string;
  items: readonly string[];
}

/** Renders the meeting page body, kept within the 100 blocks Notion accepts in one request. */
export function meetingBlocks(summary: string, sections: readonly MeetingSection[]) {
  const blocks = [paragraph(summary)];
  for (const section of sections) {
    if (section.items.length === 0) continue;
    blocks.push(heading(section.title), ...section.items.map(bullet));
  }
  return blocks.slice(0, BLOCKS_PER_REQUEST);
}
