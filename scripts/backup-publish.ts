/** node scripts/backup-publish.ts --env dev|prod --out <folder>: stores the backup, deletes the ones over 30 days and reports it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { apiFromEnv, type ApiState } from './lib/api.ts';
import { environment, need } from './lib/args.ts';
import { createStore, storeBackup } from './lib/backup-store.ts';
import type { BackupResult, Manifest } from './lib/backup.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, out: { type: 'string' } } });
const env = environment(values.env);
const out = need(values.out, '--out');
const result = JSON.parse(readFileSync('backup-result.json', 'utf8')) as BackupResult;
const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest;
const api = apiFromEnv(env);
const store = createStore({
  env,
  repository: need(process.env.BACKUPS_REPOSITORY, 'BACKUPS_REPOSITORY'),
  token: need(process.env.BACKUPS_TOKEN, 'BACKUPS_TOKEN'),
});
const { backups, removed, lost } = await storeBackup(store, out, manifest, (await api.get<ApiState>('/v1/internal/state')).backups);
await api.post('/v1/internal/jobs/report', {
  job: 'daily',
  ok: true,
  startedAt: result.startedAt,
  counts: result.counts,
  alerts: [...result.alerts, ...(lost ? ['backup_history'] : [])],
  backups,
});
console.log(`backup: stored and reported, ${backups.length} kept, ${removed} deleted`);
