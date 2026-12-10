/**
 * node scripts/publish.ts --env dev|prod --mode publish|rebuild --assets <dir>
 * Writes the new files into the assets checkout and `publish-result.json`.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { apiFromEnv } from './lib/api.ts';
import { environment, mode, need } from './lib/args.ts';
import { publish } from './lib/publish.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, mode: { type: 'string' }, assets: { type: 'string' } } });
const env = environment(values.env);
const result = await publish({ api: apiFromEnv(env), assets: need(values.assets, '--assets'), mode: mode(values.mode) });
writeFileSync('publish-result.json', JSON.stringify(result));
console.log(`publish: version ${result.version}${result.changed ? '' : ' (unchanged)'}, ${result.files} files, alerts: ${result.alerts.join(',') || 'none'}`);
