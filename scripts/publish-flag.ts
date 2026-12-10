/** node scripts/publish-flag.ts deploy|more: exit code 0 when the last turn said so. */
import { readFileSync } from 'node:fs';
import { need } from './lib/args.ts';

const name = need(process.argv[2], 'the flag name');
const result = JSON.parse(readFileSync('publish-result.json', 'utf8')) as Record<string, unknown>;
process.exitCode = result[name] === true ? 0 : 1;
