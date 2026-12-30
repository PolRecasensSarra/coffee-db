/**
 * node scripts/assets-checkout.ts --dir <checkout> --env dev|prod [--create] [--drop-credentials]
 * Puts the checkout of the private repository of the published files on the environment's branch.
 */
import { parseArgs } from 'node:util';
import { environment, need } from './lib/args.ts';
import { checkoutBranch, dropCredentials } from './lib/git.ts';

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    env: { type: 'string' },
    create: { type: 'boolean' },
    'drop-credentials': { type: 'boolean' },
  },
});
const dir = need(values.dir, '--dir');
const outcome = checkoutBranch(dir, environment(values.env), values.create === true);
if (values['drop-credentials'] === true) dropCredentials(dir);
console.log(`assets: ${outcome}`);
