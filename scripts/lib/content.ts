/** Puts the published files where the content Worker is built from. `private/` never leaves. */
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export function copyContent(assets: string, publicDir: string): void {
  const data = join(publicDir, 'data');
  // `ping.json` belongs to the code; everything else is the publisher's.
  if (existsSync(data)) {
    for (const name of readdirSync(data)) if (name !== 'ping.json') rmSync(join(data, name), { recursive: true });
  }
  rmSync(join(publicDir, 'img'), { recursive: true, force: true });
  for (const folder of ['data', 'img']) {
    const from = join(assets, folder);
    if (existsSync(from)) cpSync(from, join(publicDir, folder), { recursive: true });
  }
}
