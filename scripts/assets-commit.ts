/** node scripts/assets-commit.ts --dir <checkout>: commits and pushes the last publication. */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { need } from './lib/args.ts';
import { commitAll } from './lib/git.ts';

const { values } = parseArgs({ options: { dir: { type: 'string' } } });
const { version } = JSON.parse(readFileSync('publish-result.json', 'utf8')) as { version: number };
console.log(commitAll(need(values.dir, '--dir'), `publish v${version}`) ? 'assets: pushed' : 'assets: nothing new');
