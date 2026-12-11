/**
 * node scripts/restore.ts --env dev --from <backup folder> --identity <age key file>
 *
 * Writes the SQL and the accounts file into a temporary folder and prints the
 * commands. It applies nothing. docs/RUNBOOK.md has the whole procedure.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { need } from './lib/args.ts';
import { identityOf, prepareRestore } from './lib/restore.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, from: { type: 'string' }, identity: { type: 'string' } } });
// Restoring prod arrives with its own workflow (block 19).
if (values.env !== 'dev') throw new Error('--env must be dev');

const { manifest, files } = await prepareRestore({
  from: need(values.from, '--from'),
  to: mkdtempSync(join(tmpdir(), 'restore-')),
  identity: identityOf(readFileSync(need(values.identity, '--identity'), 'utf8')),
});
if (manifest.env !== values.env) console.log(`WARNING: this backup comes from ${manifest.env}.`);
console.log(`Backup of ${new Date(manifest.createdAt).toISOString()} (${manifest.env}):`, manifest.counts);
console.log(`
These overwrite the dev databases. Run them from apps/api, one at a time:

  pnpm exec wrangler d1 execute coffee-db-dev --remote --env dev --file "${files.catalog}"
  pnpm exec wrangler d1 execute library-dev --remote --env dev --file "${files.library}"

Accounts (only into the local emulator): ${files.auth}
Afterwards, publish with mode=rebuild and delete that folder: it holds personal data.
`);
