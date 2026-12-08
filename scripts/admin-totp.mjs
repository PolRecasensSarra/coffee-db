#!/usr/bin/env node
// Block 3: creates the admin panel's second factor for one environment.
// Run by Pol on his PC (needs `wrangler login`), never by a workflow:
//
//   node scripts/admin-totp.mjs dev
//   node scripts/admin-totp.mjs prod
//
// It makes a new random key, stores it as the ADMIN_TOTP_SECRET secret of
// coffee-db-admin-<env> and prints it once, to add to an authenticator app
// (Google Authenticator: "+" → "Enter a setup key", time based). The key is
// not saved anywhere else. Running it again replaces the key: the old codes
// and every open admin session stop working (use it if the phone is lost).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const env = process.argv[2];
if (env !== 'dev' && env !== 'prod') {
  console.error('Usage: node scripts/admin-totp.mjs dev|prod');
  process.exit(1);
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(bytes) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

const secret = base32(randomBytes(20)); // 160 bits, as RFC 4226 recommends
const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

const child = spawn(
  process.execPath,
  [wrangler, 'secret', 'put', 'ADMIN_TOTP_SECRET', '--env', env, '--config', 'apps/admin/wrangler.jsonc'],
  { cwd: root, stdio: ['pipe', 'inherit', 'inherit'] },
);
child.stdin.end(secret);
child.on('exit', (code) => {
  if (code !== 0) {
    console.error(`\nwrangler failed (exit ${code}). Nothing changed. Is wrangler logged in?`);
    process.exit(code ?? 1);
  }
  const label = encodeURIComponent(`Remembrew admin (${env})`);
  console.log(`\nDone. Add this key to your authenticator app now (it is shown only once):\n`);
  console.log(`  Account: Remembrew admin (${env})`);
  console.log(`  Key:     ${secret.match(/.{1,4}/g).join(' ')}`);
  console.log(`  Type:    time based, 6 digits, 30 seconds\n`);
  console.log(`  Or as a link: otpauth://totp/${label}?secret=${secret}&issuer=Remembrew&algorithm=SHA1&digits=6&period=30\n`);
  console.log('Then clear this terminal (cls) so the key does not stay on screen.');
});
