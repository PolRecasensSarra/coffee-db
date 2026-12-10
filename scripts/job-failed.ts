/** node scripts/job-failed.ts --env dev|prod --job publish|rebuild|daily */
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment, job } from './lib/args.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, job: { type: 'string' } } });
await apiFromEnv(environment(values.env)).post('/v1/internal/jobs/report', { job: job(values.job), startedAt: Date.now(), ok: false });
