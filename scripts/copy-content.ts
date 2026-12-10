/** node scripts/copy-content.ts --assets <checkout>: published files into apps/content/public. */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { need } from './lib/args.ts';
import { copyContent } from './lib/content.ts';

const { values } = parseArgs({ options: { assets: { type: 'string' } } });
copyContent(need(values.assets, '--assets'), join(import.meta.dirname, '..', 'apps', 'content', 'public'));
