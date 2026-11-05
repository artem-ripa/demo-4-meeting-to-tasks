import type { CreateDatabaseParameters } from '@notionhq/client';

export type NotionProperties = NonNullable<
  NonNullable<CreateDatabaseParameters['initial_data_source']>['properties']
>;

export interface DatabaseSpec {
  title: string;
  properties: NotionProperties;
}

const select = (...names: string[]) => ({ select: { options: names.map((name) => ({ name })) } });
const richText = { rich_text: {} };

export const MEETING_STATUSES = [
  'Processing',
  'Pending review',
  'Done',
  'Failed',
  'Cancelled',
] as const;
export const TASK_STATUSES = ['To do', 'In progress', 'Done'] as const;

export const peopleSpec: DatabaseSpec = {
  title: 'People',
  properties: {
    Name: { title: {} },
    Aliases: richText,
    'Telegram chat ID': richText,
    Role: richText,
  },
};

export const meetingsSpec: DatabaseSpec = {
  title: 'Meetings',
  properties: {
    Title: { title: {} },
    Date: { date: {} },
    Source: select('telegram', 'drive', 'webhook'),
    Status: select(...MEETING_STATUSES),
    'Source hash': richText,
    Summary: richText,
    'Cost USD': { number: { format: 'dollar' } },
    'Prompt version': richText,
    // Review state lives here, so a restart of n8n cannot lose an unconfirmed draft.
    'Draft JSON': richText,
    'Review chat ID': richText,
    'Review message ID': richText,
  },
};

/** Needs the other two data source IDs. Creating it also adds the "Tasks" column to Meetings. */
export function tasksSpec(peopleDataSourceId: string, meetingsDataSourceId: string): DatabaseSpec {
  return {
    title: 'Tasks',
    properties: {
      Title: { title: {} },
      Description: richText,
      Owner: { relation: { data_source_id: peopleDataSourceId, single_property: {} } },
      'Due date': { date: {} },
      Priority: select('low', 'medium', 'high'),
      Status: select(...TASK_STATUSES),
      'Source quote': richText,
      Timestamp: { number: {} },
      'Needs review': { checkbox: {} },
      // Stable per draft item: a retried confirmation finds the task instead of duplicating it.
      'Task key': richText,
      Meeting: {
        relation: {
          data_source_id: meetingsDataSourceId,
          dual_property: { synced_property_name: 'Tasks' },
        },
      },
    },
  };
}
