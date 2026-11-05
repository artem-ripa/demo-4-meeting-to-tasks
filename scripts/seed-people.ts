import { demoPeople } from './data/people.js';
import { requireEnv, runScript } from './lib/env.js';
import { createNotionClient, upsertPerson } from './lib/notion.js';

runScript(async () => {
  const env = requireEnv('NOTION_TOKEN', 'NOTION_PEOPLE_DS_ID');
  const notion = createNotionClient(env.NOTION_TOKEN);
  // Optional: lets a tester receive the owner notifications meant for the first demo person.
  const demoChatId = process.env.SEED_OWNER_CHAT_ID || undefined;

  for (const [index, person] of demoPeople.entries()) {
    const telegramChatId = index === 0 ? demoChatId : undefined;
    const outcome = await upsertPerson(notion, env.NOTION_PEOPLE_DS_ID, {
      ...person,
      telegramChatId,
    });
    console.log(`${person.name}: ${outcome}`);
  }
});
