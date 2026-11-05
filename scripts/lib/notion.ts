import {
  Client,
  collectPaginatedAPI,
  isFullBlock,
  type UpdateDataSourceParameters,
} from '@notionhq/client';
import {
  meetingsSpec,
  peopleSpec,
  tasksSpec,
  type DatabaseSpec,
  type NotionProperties,
} from './notion-schema.js';

export const NOTION_VERSION = '2026-03-11';

export function createNotionClient(auth: string, fetchImpl?: typeof fetch): Client {
  return new Client({
    auth,
    notionVersion: NOTION_VERSION,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}

export interface EnsuredDatabase {
  title: string;
  dataSourceId: string;
  created: boolean;
  addedProperties: string[];
}

async function findChildDatabases(notion: Client, parentPageId: string) {
  const blocks = await collectPaginatedAPI(notion.blocks.children.list, {
    block_id: parentPageId,
  });
  const databases = new Map<string, string>();
  for (const block of blocks) {
    if (isFullBlock(block) && block.type === 'child_database') {
      databases.set(block.child_database.title, block.id);
    }
  }
  return databases;
}

async function firstDataSourceId(notion: Client, databaseId: string): Promise<string> {
  const database = await notion.databases.retrieve({ database_id: databaseId });
  const dataSourceId = 'data_sources' in database ? database.data_sources[0]?.id : undefined;
  if (!dataSourceId) throw new Error(`Database ${databaseId} has no data source`);
  return dataSourceId;
}

export function findMissingProperties(
  wanted: NotionProperties,
  existingNames: readonly string[],
): NotionProperties {
  return Object.fromEntries(
    Object.entries(wanted).filter(([name]) => !existingNames.includes(name)),
  );
}

async function addMissingProperties(notion: Client, dataSourceId: string, spec: DatabaseSpec) {
  const current = await notion.dataSources.retrieve({ data_source_id: dataSourceId });
  const existing = 'properties' in current ? Object.keys(current.properties) : [];
  const missing = findMissingProperties(spec.properties, existing);
  const addedProperties = Object.keys(missing);
  if (addedProperties.length > 0) {
    await notion.dataSources.update({
      data_source_id: dataSourceId,
      // The SDK types the create and update configurations separately; the shapes used here are valid for both.
      properties: missing as UpdateDataSourceParameters['properties'],
    });
  }
  return addedProperties;
}

async function ensureDatabase(
  notion: Client,
  parentPageId: string,
  existing: ReadonlyMap<string, string>,
  spec: DatabaseSpec,
): Promise<EnsuredDatabase> {
  const databaseId = existing.get(spec.title);
  if (databaseId) {
    const dataSourceId = await firstDataSourceId(notion, databaseId);
    const addedProperties = await addMissingProperties(notion, dataSourceId, spec);
    return { title: spec.title, dataSourceId, created: false, addedProperties };
  }
  const created = await notion.databases.create({
    parent: { type: 'page_id', page_id: parentPageId },
    title: [{ type: 'text', text: { content: spec.title } }],
    initial_data_source: { properties: spec.properties },
  });
  return {
    title: spec.title,
    dataSourceId: await firstDataSourceId(notion, created.id),
    created: true,
    addedProperties: [],
  };
}

/** Safe to run repeatedly: existing databases are reused and only gain missing columns. */
export async function ensureDatabases(notion: Client, parentPageId: string) {
  const existing = await findChildDatabases(notion, parentPageId);
  const people = await ensureDatabase(notion, parentPageId, existing, peopleSpec);
  const meetings = await ensureDatabase(notion, parentPageId, existing, meetingsSpec);
  const tasks = await ensureDatabase(
    notion,
    parentPageId,
    existing,
    tasksSpec(people.dataSourceId, meetings.dataSourceId),
  );
  return { people, meetings, tasks };
}

export interface PersonSeed {
  name: string;
  aliases: readonly string[];
  role: string;
  telegramChatId?: string | undefined;
}

const richText = (content: string) => ({
  rich_text: [{ type: 'text' as const, text: { content } }],
});

function personProperties(person: PersonSeed) {
  return {
    Name: { title: [{ type: 'text' as const, text: { content: person.name } }] },
    Aliases: richText(person.aliases.join(', ')),
    Role: richText(person.role),
    // Written only when provided, so re-seeding never erases an ID added by hand in Notion.
    ...(person.telegramChatId ? { 'Telegram chat ID': richText(person.telegramChatId) } : {}),
  };
}

export async function upsertPerson(
  notion: Client,
  dataSourceId: string,
  person: PersonSeed,
): Promise<'created' | 'updated'> {
  const { results } = await notion.dataSources.query({
    data_source_id: dataSourceId,
    filter: { property: 'Name', title: { equals: person.name } },
    page_size: 1,
  });
  const match = results[0];
  if (match) {
    await notion.pages.update({ page_id: match.id, properties: personProperties(person) });
    return 'updated';
  }
  await notion.pages.create({
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties: personProperties(person),
  });
  return 'created';
}
