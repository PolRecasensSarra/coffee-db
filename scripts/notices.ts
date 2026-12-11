/**
 * node scripts/notices.ts --env dev|prod
 * Sends the waiting emails (block 8). Without the SMTP secrets it does
 * nothing and succeeds.
 */
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment } from './lib/args.ts';
import { notify } from './lib/notify.ts';

const { values } = parseArgs({ options: { env: { type: 'string' } } });
const env = environment(values.env);
await notify({ env, api: () => apiFromEnv(env), variables: process.env });
