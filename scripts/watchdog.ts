/** node scripts/watchdog.ts: is the last backup of prod recent, and are the old ones gone? */
import { need } from './lib/args.ts';
import { createStore } from './lib/backup-store.ts';
import { checkBackups } from './lib/watchdog.ts';

const store = createStore({
  env: 'prod',
  repository: need(process.env.BACKUPS_REPOSITORY, 'BACKUPS_REPOSITORY'),
  token: need(process.env.BACKUPS_TOKEN, 'BACKUPS_TOKEN'),
});
const { hours, days } = checkBackups(await store.list(), Date.now());
console.log(`The last backup is ${hours} hours old and the first one ${days} days.`);
