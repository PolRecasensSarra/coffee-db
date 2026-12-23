/** node scripts/watchdog.ts --backups <checkout of coffee-db-backups> */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { need } from './lib/args.ts';
import type { Manifest } from './lib/backup.ts';
import { readJson } from './lib/files.ts';
import { backupAge } from './lib/watchdog.ts';

const { values } = parseArgs({ options: { backups: { type: 'string' } } });
const hours = backupAge(readJson<Manifest>(join(need(values.backups, '--backups'), 'manifest.json')), Date.now());
console.log(`The last backup is ${hours} hours old.`);
