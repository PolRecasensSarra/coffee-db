/** node scripts/publish-complete.ts --env dev|prod: only after a good deploy. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment } from './lib/args.ts';
import { complete } from './lib/complete.ts';
import type { PublishResult } from './lib/publish.ts';

const { values } = parseArgs({ options: { env: { type: 'string' } } });
const result = JSON.parse(readFileSync('publish-result.json', 'utf8')) as PublishResult;
await complete(apiFromEnv(environment(values.env)), result);
console.log(`publish: version ${result.version} confirmed${result.more ? ', more changes left' : ''}`);
