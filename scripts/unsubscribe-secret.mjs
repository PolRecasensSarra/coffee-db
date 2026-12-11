#!/usr/bin/env node
// Block 5/8: creates the key that signs the one-click unsubscribe links of
// one environment. Run by Pol on his PC (needs `wrangler login` and
// `gh auth login`), never by a workflow:
//
//   node scripts/unsubscribe-secret.mjs dev
//   node scripts/unsubscribe-secret.mjs prod
//
// It makes a new random key and stores it, without printing it, in the two
// places that need the same value: the UNSUBSCRIBE_SECRET secret of
// coffee-db-api-<env> (checks the links) and the UNSUBSCRIBE_SECRET secret of
// the GitHub environment where publish.yml runs, which signs the links in the
// emails: dev, or prod-jobs (and also prod) for prod.
// Running it again replaces the key: links in emails already sent stop
// working (they lead to a page that says to change it in Account).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const env = process.argv[2];
if (env !== 'dev' && env !== 'prod') {
  console.error('Usage: node scripts/unsubscribe-secret.mjs dev|prod');
  process.exit(1);
}

const secret = randomBytes(48).toString('base64url'); // 384 bits
const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

function run(command, args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['pipe', 'inherit', 'inherit'], shell: false });
    child.stdin.end(secret);
    child.on('error', () => reject(new Error(`${label} could not start. Is it installed?`)));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${label} failed (exit ${code}).`))));
  });
}

try {
  await run(
    process.execPath,
    [wrangler, 'secret', 'put', 'UNSUBSCRIBE_SECRET', '--env', env, '--config', 'apps/api/wrangler.jsonc'],
    'wrangler',
  );
  // The prod workflows run in prod-jobs (no approval click), not in prod.
  const targets = env === 'prod' ? ['prod', 'prod-jobs'] : [env];
  for (const target of targets) {
    await run('gh', ['secret', 'set', 'UNSUBSCRIBE_SECRET', '--env', target, '--repo', 'PolRecasensSarra/coffee-db'], 'gh');
  }
  console.log(`\nDone: UNSUBSCRIBE_SECRET set in coffee-db-api-${env} and in the GitHub environment(s) ${targets.join(' and ')}.`);
} catch (error) {
  console.error(`\n${error.message} If only GitHub failed, run the script again: it makes a new key for both.`);
  process.exit(1);
}
