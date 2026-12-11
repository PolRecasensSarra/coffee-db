/** node scripts/backup-commit.ts --env dev|prod --out <checkout>: pushes the backup and then reports it. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment, need } from './lib/args.ts';
import type { BackupResult } from './lib/backup.ts';
import { commitAll, headOf } from './lib/git.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, out: { type: 'string' } } });
const out = need(values.out, '--out');
const result = JSON.parse(readFileSync('backup-result.json', 'utf8')) as BackupResult;
commitAll(out, `backup ${new Date(result.startedAt).toISOString().slice(0, 10)}`);
await apiFromEnv(environment(values.env)).post('/v1/internal/jobs/report', {
  job: 'daily',
  ok: true,
  startedAt: result.startedAt,
  counts: result.counts,
  alerts: result.alerts,
  backupsHead: headOf(out),
});
console.log('backup: pushed and reported');
