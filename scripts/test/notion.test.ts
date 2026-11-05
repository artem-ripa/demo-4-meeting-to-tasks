import { beforeEach, describe, expect, it } from 'vitest';
import {
  createNotionClient,
  ensureDatabases,
  findMissingProperties,
  upsertPerson,
} from '../lib/notion.js';
import { peopleSpec, tasksSpec } from '../lib/notion-schema.js';

interface FakeDatabase {
  id: string;
  title: string;
  dataSourceId: string;
  properties: Record<string, unknown>;
}

/** A small in-memory Notion, reached through the real SDK via its fetch option. */
class FakeNotion {
  databases: FakeDatabase[] = [];
  pages: { id: string; properties: Record<string, unknown>; parent: unknown }[] = [];
  requests: { method: string; path: string; version: string | null; body: unknown }[] = [];

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init?.headers);
    this.requests.push({
      method,
      path: url.pathname,
      version: headers.get('notion-version'),
      body,
    });
    return Response.json(this.route(method, url.pathname, body as Record<string, unknown>));
  };

  private route(method: string, path: string, body: Record<string, unknown>): unknown {
    const parts = path.split('/').filter(Boolean).slice(1);
    const [resource, id, action] = parts;
    if (resource === 'blocks') {
      return {
        object: 'list',
        has_more: false,
        next_cursor: null,
        results: this.databases.map((database) => ({
          object: 'block',
          id: database.id,
          type: 'child_database',
          child_database: { title: database.title },
        })),
      };
    }
    if (resource === 'databases' && method === 'POST') return this.createDatabase(body);
    if (resource === 'databases') {
      const database = this.databases.find((entry) => entry.id === id);
      return {
        object: 'database',
        id,
        data_sources: [{ id: database?.dataSourceId, name: database?.title }],
      };
    }
    if (resource === 'data_sources' && action === 'query') return this.query(id, body);
    if (resource === 'data_sources') return this.dataSource(method, id, body);
    if (resource === 'pages') return this.page(method, id, body);
    throw new Error(`Unexpected request: ${method} ${path}`);
  }

  private createDatabase(body: Record<string, unknown>) {
    const index = this.databases.length + 1;
    const title = (body.title as { text: { content: string } }[])[0]?.text.content ?? '';
    const { properties } = body.initial_data_source as { properties: Record<string, unknown> };
    this.databases.push({ id: `db-${index}`, title, dataSourceId: `ds-${index}`, properties });
    return { object: 'database', id: `db-${index}`, data_sources: [] };
  }

  private dataSource(method: string, id: string | undefined, body: Record<string, unknown>) {
    const database = this.databases.find((entry) => entry.dataSourceId === id);
    if (method === 'PATCH' && database) {
      Object.assign(database.properties, body.properties);
    }
    return { object: 'data_source', id, properties: database?.properties ?? {} };
  }

  private query(id: string | undefined, body: Record<string, unknown>) {
    const wanted = (body.filter as { title: { equals: string } }).title.equals;
    const results = this.pages.filter((page) => {
      const name = page.properties.Name as { title: { text: { content: string } }[] };
      return (
        (page.parent as { data_source_id: string }).data_source_id === id &&
        name.title[0]?.text.content === wanted
      );
    });
    return { object: 'list', has_more: false, next_cursor: null, results };
  }

  private page(method: string, id: string | undefined, body: Record<string, unknown>) {
    if (method === 'POST') {
      const page = {
        id: `page-${this.pages.length + 1}`,
        object: 'page',
        parent: body.parent,
        properties: body.properties as Record<string, unknown>,
      };
      this.pages.push(page);
      return page;
    }
    const page = this.pages.find((entry) => entry.id === id);
    if (page) Object.assign(page.properties, body.properties);
    return page;
  }
}

let fake: FakeNotion;
const client = () => createNotionClient('test-token', fake.fetch);

beforeEach(() => {
  fake = new FakeNotion();
});

describe('ensureDatabases', () => {
  it('creates the three databases with the current Notion API version', async () => {
    const result = await ensureDatabases(client(), 'parent');
    expect(fake.databases.map((database) => database.title)).toEqual([
      'People',
      'Meetings',
      'Tasks',
    ]);
    expect(result.tasks.created).toBe(true);
    expect(fake.requests[0]?.version).toBe('2026-03-11');
  });

  it('points Tasks relations at data sources, not databases', async () => {
    const { people, meetings } = await ensureDatabases(client(), 'parent');
    const tasks = fake.databases.find((database) => database.title === 'Tasks');
    expect(tasks?.properties.Owner).toEqual({
      relation: { data_source_id: people.dataSourceId, single_property: {} },
    });
    expect(tasks?.properties.Meeting).toEqual({
      relation: {
        data_source_id: meetings.dataSourceId,
        dual_property: { synced_property_name: 'Tasks' },
      },
    });
  });

  it('does not duplicate anything when run again', async () => {
    const first = await ensureDatabases(client(), 'parent');
    const second = await ensureDatabases(client(), 'parent');
    expect(fake.databases).toHaveLength(3);
    expect(second.people.created).toBe(false);
    expect(second.tasks.dataSourceId).toBe(first.tasks.dataSourceId);
    expect(second.meetings.addedProperties).toEqual([]);
  });

  it('adds columns missing from an existing database', async () => {
    await ensureDatabases(client(), 'parent');
    const meetings = fake.databases.find((database) => database.title === 'Meetings');
    delete meetings?.properties['Draft JSON'];
    const second = await ensureDatabases(client(), 'parent');
    expect(second.meetings.addedProperties).toEqual(['Draft JSON']);
    expect(meetings?.properties).toHaveProperty('Draft JSON');
  });

  it('creates all the fields from the specification', async () => {
    await ensureDatabases(client(), 'parent');
    const names = (title: string) =>
      Object.keys(fake.databases.find((database) => database.title === title)?.properties ?? {});
    expect(names('Meetings')).toEqual(
      expect.arrayContaining([
        'Title',
        'Date',
        'Source',
        'Status',
        'Source hash',
        'Summary',
        'Cost USD',
        'Prompt version',
      ]),
    );
    expect(names('Tasks')).toEqual(
      expect.arrayContaining([
        'Title',
        'Description',
        'Owner',
        'Due date',
        'Priority',
        'Status',
        'Source quote',
        'Timestamp',
        'Needs review',
        'Meeting',
      ]),
    );
    expect(names('People')).toEqual(['Name', 'Aliases', 'Telegram chat ID', 'Role']);
  });
});

describe('findMissingProperties', () => {
  it('returns only the absent properties', () => {
    const missing = findMissingProperties(peopleSpec.properties, ['Name', 'Aliases', 'Role']);
    expect(Object.keys(missing)).toEqual(['Telegram chat ID']);
  });

  it('returns nothing when all exist', () => {
    const { properties } = tasksSpec('a', 'b');
    expect(findMissingProperties(properties, Object.keys(properties))).toEqual({});
  });
});

describe('upsertPerson', () => {
  const person = { name: 'Taras Melnychuk', aliases: ['Тарас', 'Taras'], role: 'Backend engineer' };

  it('creates a person under the data source parent', async () => {
    expect(await upsertPerson(client(), 'ds-1', person)).toBe('created');
    expect(fake.pages[0]?.parent).toEqual({ type: 'data_source_id', data_source_id: 'ds-1' });
    expect(fake.pages[0]?.properties.Aliases).toMatchObject({
      rich_text: [{ text: { content: 'Тарас, Taras' } }],
    });
  });

  it('updates instead of duplicating', async () => {
    await upsertPerson(client(), 'ds-1', person);
    const outcome = await upsertPerson(client(), 'ds-1', { ...person, role: 'Tech lead' });
    expect(outcome).toBe('updated');
    expect(fake.pages).toHaveLength(1);
  });

  it('keeps a hand-entered chat ID when none is provided', async () => {
    await upsertPerson(client(), 'ds-1', { ...person, telegramChatId: '12345' });
    await upsertPerson(client(), 'ds-1', person);
    expect(fake.pages[0]?.properties['Telegram chat ID']).toMatchObject({
      rich_text: [{ text: { content: '12345' } }],
    });
  });
});
