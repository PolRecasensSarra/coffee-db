/**
 * node scripts/assets-checkout.ts --dir <checkout> --env dev|prod [--create] [--history] [--drop-credentials]
 * Puts the checkout of a private repository (assets or backups) on the environment's branch.
 */
import { parseArgs } from 'node:util';
import { environment, need } from './lib/args.ts';
import { checkoutBranch, dropCredentials } from './lib/git.ts';

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    env: { type: 'string' },
    create: { type: 'boolean' },
    // The backups need every commit, to see that none was rewritten.
    history: { type: 'boolean' },
    'drop-credentials': { type: 'boolean' },
  },
});
const dir = need(values.dir, '--dir');
const outcome = checkoutBranch(dir, environment(values.env), values.create === true, values.history === true);
if (values['drop-credentials'] === true) dropCredentials(dir);
console.log(`assets: ${outcome}`);
