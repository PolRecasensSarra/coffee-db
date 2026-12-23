/**
 * node scripts/restore.ts --env dev|prod --from <backup folder> --identity <age key file>
 *
 * Writes the SQL and the accounts file into a temporary folder and prints the
 * commands. It applies nothing. docs/RUNBOOK.md has the whole procedure.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { environment, need } from './lib/args.ts';
import { identityOf, prepareRestore } from './lib/restore.ts';

const { values } = parseArgs({ options: { env: { type: 'string' }, from: { type: 'string' }, identity: { type: 'string' } } });
const env = environment(values.env);

const { manifest, files } = await prepareRestore({
  env,
  from: need(values.from, '--from'),
  to: mkdtempSync(join(tmpdir(), 'restore-')),
  identity: identityOf(readFileSync(need(values.identity, '--identity'), 'utf8')),
});
console.log(`Backup of ${new Date(manifest.createdAt).toISOString()} (${manifest.env}):`, manifest.counts);
const catalog = `coffee-db-${env}`;
const library = `library-${env}`;
console.log(`
These overwrite the ${env} databases. Run them in this order, one at a time, the wrangler ones from apps/api.

1. Close writing:

  gh workflow run lockdown.yml -f environment=${env} -f enabled=on

2. Note the bookmark of each database, to be able to go back:

  pnpm exec wrangler d1 time-travel info ${catalog} --env ${env}
  pnpm exec wrangler d1 time-travel info ${library} --env ${env}

3. Restore. Writing stays closed afterwards, until you reopen it:

  pnpm exec wrangler d1 execute ${catalog} --remote --env ${env} --file "${files.catalog}"
  pnpm exec wrangler d1 execute ${library} --remote --env ${env} --file "${files.library}"

To go back to how it was:

  pnpm exec wrangler d1 time-travel restore ${catalog} --env ${env} --bookmark=<bookmark>
  pnpm exec wrangler d1 time-travel restore ${library} --env ${env} --bookmark=<bookmark>

Accounts (only into the local emulator): ${files.auth}
docs/RUNBOOK.md ("Restore from a backup") has the steps that follow. Delete that folder when done: it holds personal data.
`);
