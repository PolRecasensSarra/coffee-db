/**
 * Turns a backup back into files to apply by hand: SQL for the two D1
 * databases and the accounts for `firebase auth:import`. Nothing is applied here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { restoreSql, restoreStatements, type BackupRow, type RestoreDb } from '@coffee-db/db/restore';
import { Decrypter } from 'age-encryption';
import type { AuthUser } from './auth.ts';
import type { Manifest } from './backup.ts';
import { sha256, writeFile } from './files.ts';

/** The fields `auth:import` takes; Google lists the last sign-in under another name. */
const IMPORTED = [
  'localId',
  'email',
  'emailVerified',
  'passwordHash',
  'salt',
  'displayName',
  'photoUrl',
  'phoneNumber',
  'createdAt',
  'providerUserInfo',
  'disabled',
  'customAttributes',
];

export function forImport(users: readonly AuthUser[]) {
  return {
    users: users.map((user) => ({
      ...Object.fromEntries(IMPORTED.filter((field) => user[field] !== undefined).map((field) => [field, user[field]])),
      ...(user.lastLoginAt === undefined ? {} : { lastSignedInAt: user.lastLoginAt }),
    })),
  };
}

/** The identity is the second line of the age key file; comments are skipped. */
export function identityOf(keyFile: string): string {
  const line = keyFile.split('\n').find((l) => l.trim().startsWith('AGE-SECRET-KEY-'));
  if (line === undefined) throw new Error('No age private key in that file');
  return line.trim();
}

export interface RestoreOptions {
  /** The environment to restore: the backup must come from the same one. */
  env: Manifest['env'];
  from: string;
  /** Folder for the plain files: personal data, delete it when done. */
  to: string;
  identity: string;
}

export interface Restored {
  manifest: Manifest;
  files: { catalog: string; library: string; auth: string };
}

export async function prepareRestore({ env, from, to, identity }: RestoreOptions): Promise<Restored> {
  const manifest = JSON.parse(readFileSync(join(from, 'manifest.json'), 'utf8')) as Manifest;
  if (manifest.env !== env) throw new Error(`This backup comes from ${manifest.env}, not from ${env}`);
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const tables: Record<RestoreDb, Record<string, BackupRow[]>> = { catalog: {}, library: {} };
  let users: AuthUser[] | undefined;
  for (const file of manifest.files) {
    if (!/^(catalog|auth|library-\d{3})\.json(\.gz)?\.age$/.test(file.name)) throw new Error('Unexpected file in the manifest');
    const bytes = readFileSync(join(from, file.name));
    if (sha256(bytes) !== file.sha256) throw new Error(`${file.name} is not the file the manifest describes`);
    const plain = await decrypter.decrypt(bytes);
    // The first backups were not compressed (`.json.age`).
    const json = Buffer.from(file.name.endsWith('.gz.age') ? gunzipSync(plain) : plain).toString('utf8');
    const content = JSON.parse(json) as { tables?: Record<string, BackupRow[]>; users?: AuthUser[] };
    if (file.name.startsWith('auth.')) {
      users = content.users;
      continue;
    }
    const into = tables[file.name.startsWith('catalog.') ? 'catalog' : 'library'];
    for (const [table, rows] of Object.entries(content.tables ?? {})) (into[table] ??= []).push(...rows);
  }
  if (users === undefined) throw new Error('The backup has no accounts file');
  const files = {
    catalog: join(to, 'restore-catalog.sql'),
    library: join(to, 'restore-library.sql'),
    auth: join(to, 'restore-auth.json'),
  };
  writeFile(files.catalog, restoreSql(restoreStatements('catalog', tables.catalog)));
  writeFile(files.library, restoreSql(restoreStatements('library', tables.library)));
  writeFile(files.auth, JSON.stringify(forImport(users)));
  return { manifest, files };
}
