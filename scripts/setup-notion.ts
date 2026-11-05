import { requireEnv, runScript } from './lib/env.js';
import { createNotionClient, ensureDatabases, type EnsuredDatabase } from './lib/notion.js';

function describe(database: EnsuredDatabase): string {
  if (database.created) return `${database.title}: created`;
  const added = database.addedProperties;
  return `${database.title}: exists${added.length > 0 ? `, added ${added.join(', ')}` : ''}`;
}

runScript(async () => {
  const env = requireEnv('NOTION_TOKEN', 'NOTION_PARENT_PAGE_ID');
  const notion = createNotionClient(env.NOTION_TOKEN);
  const { people, meetings, tasks } = await ensureDatabases(notion, env.NOTION_PARENT_PAGE_ID);

  for (const database of [people, meetings, tasks]) console.log(describe(database));
  console.log('\nAdd to .env:');
  console.log(`NOTION_MEETINGS_DS_ID=${meetings.dataSourceId}`);
  console.log(`NOTION_TASKS_DS_ID=${tasks.dataSourceId}`);
  console.log(`NOTION_PEOPLE_DS_ID=${people.dataSourceId}`);
});
