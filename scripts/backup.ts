/**
 * node scripts/backup.ts --env dev|prod --out <checkout of coffee-db-backups>
 * Writes the encrypted files and `backup-result.json`.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment, need } from './lib/args.ts';
import { backup } from './lib/backup.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, out: { type: 'string' } } });
const env = environment(values.env);
const result = await backup({
  api: apiFromEnv(env),
  env,
  out: need(values.out, '--out'),
  recipient: need(process.env.AGE_RECIPIENT, 'AGE_RECIPIENT'),
  project: need(process.env.FIREBASE_PROJECT_ID, 'FIREBASE_PROJECT_ID'),
  token: need(process.env.ACCESS_TOKEN, 'ACCESS_TOKEN'),
});
writeFileSync('backup-result.json', JSON.stringify(result));
