/**
 * The daily backup (block 7): every table and every account, compressed and
 * encrypted with age, one file per thing and overwritten each day (git keeps the days). Only
 * the manifest is readable, and it holds counts and sizes, never data.
 */
import { join } from 'node:path';
import { RESTORE_TABLES, type BackupRow, type RestoreDb } from '@coffee-db/db/restore';
import { Encrypter } from 'age-encryption';
import type { Api, ApiState } from './api.ts';
import { goneAccounts, hashesMissing, listAuthUsers, signupSpike, type AuthUser } from './auth.ts';
import { jsonGz, listFiles, prune, sha256, writeFile } from './files.ts';
import { isAncestor } from './git.ts';

/** Library part before compressing and encrypting: GitHub refuses files over 100 MB. */
export const PART_BYTES = 40 * 1024 * 1024;
const RECONCILE_BATCH = 50;

export type BackupAlert = 'backup_history' | 'reconcile_blocked' | 'auth_hashes_missing' | 'signup_spike';

export interface Manifest {
  createdAt: number;
  env: 'dev' | 'prod';
  files: Array<{ name: string; bytes: number; sha256: string }>;
  counts: Record<string, number>;
}

export interface BackupResult {
  startedAt: number;
  counts: Record<string, number>;
  alerts: BackupAlert[];
}

export interface BackupOptions {
  api: Api;
  env: 'dev' | 'prod';
  /** Checkout of coffee-db-backups, on the environment's branch, with history. */
  out: string;
  /** `age1…`: only its private key, kept by the admin, opens the files. */
  recipient: string;
  project: string;
  token: string;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: string) => void;
  partBytes?: number;
}

async function exportTable(api: Api, db: RestoreDb, table: string): Promise<BackupRow[]> {
  const rows: BackupRow[] = [];
  let cursor = '';
  let more = true;
  while (more) {
    const page = await api.get<{ items: BackupRow[]; cursor: string | null; more: boolean }>(
      `/v1/internal/export?db=${db}&table=${table}&cursor=${cursor}`,
    );
    rows.push(...page.items);
    cursor = page.cursor ?? '';
    more = page.more;
  }
  return rows;
}

/** Cuts the rows of the tables into parts of at most `max` bytes of JSON. */
function split(tables: Record<string, BackupRow[]>, max: number): Array<Record<string, BackupRow[]>> {
  const parts: Array<Record<string, BackupRow[]>> = [{}];
  let size = 0;
  for (const [table, rows] of Object.entries(tables)) {
    let current = parts.at(-1) as Record<string, BackupRow[]>;
    current[table] ??= [];
    for (const row of rows) {
      const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (size + bytes > max && size > 0) {
        current = { [table]: [] };
        parts.push(current);
        size = 0;
      }
      (current[table] ??= []).push(row);
      size += bytes;
    }
  }
  return parts;
}

export async function backup(options: BackupOptions): Promise<BackupResult> {
  const { api, out } = options;
  const log = options.log ?? console.log;
  const startedAt = (options.now ?? Date.now)();
  const counts: Record<string, number> = {};
  const alerts: BackupAlert[] = [];

  const remote = await api.get<ApiState>('/v1/internal/state');
  // The last backup must still be in the history of the branch.
  if (remote.backupsHead !== null && !isAncestor(out, remote.backupsHead)) alerts.push('backup_history');

  // D1 first, Auth afterwards: a new account is in Auth before it is in D1.
  const dumps: Record<RestoreDb, Record<string, BackupRow[]>> = { catalog: {}, library: {} };
  for (const db of ['catalog', 'library'] as const) {
    for (const table of RESTORE_TABLES[db]) {
      const rows = await exportTable(api, db, table);
      dumps[db][table] = rows;
      counts[`${db}.${table}`] = rows.length;
    }
  }
  const users = await listAuthUsers(options.project, options.token, options.fetcher);
  counts['auth.users'] = users.length;
  if (hashesMissing(users)) alerts.push('auth_hashes_missing');
  if (signupSpike(users, startedAt)) alerts.push('signup_spike');

  const encrypter = new Encrypter();
  encrypter.addRecipient(options.recipient);
  const files: Manifest['files'] = [];
  const write = async (name: string, value: unknown) => {
    const bytes = await encrypter.encrypt(jsonGz(value));
    writeFile(join(out, name), bytes);
    files.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
  };
  await write('catalog.json.gz.age', { tables: dumps.catalog });
  const parts = split(dumps.library, options.partBytes ?? PART_BYTES);
  for (const [i, tables] of parts.entries()) await write(`library-${String(i).padStart(3, '0')}.json.gz.age`, { tables });
  await write('auth.json.gz.age', { users });
  const manifest: Manifest = { createdAt: startedAt, env: options.env, files, counts };
  writeFile(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  // Parts left from a bigger day; the repository's own files stay.
  const written = new Set(files.map((file) => file.name));
  prune(out, new Set(listFiles(out).filter((name) => !name.endsWith('.age') || written.has(name))));

  await reconcile(api, dumps, users, alerts, counts);
  log(`backup: ${files.length} files, ${users.length} accounts, alerts: ${alerts.join(',') || 'none'}`);
  return { startedAt, counts, alerts };
}

/** Accounts deleted outside the app leave D1 too, unless there are too many to be true. */
async function reconcile(
  api: Api,
  dumps: Record<RestoreDb, Record<string, BackupRow[]>>,
  users: readonly AuthUser[],
  alerts: BackupAlert[],
  counts: Record<string, number>,
): Promise<void> {
  const stored = new Set<string>(
    [...(dumps.catalog.users ?? []), ...(dumps.library.items ?? [])].map((row) => String(row.uid)),
  );
  const gone = goneAccounts(stored, users);
  if (gone === null) {
    alerts.push('reconcile_blocked');
    return;
  }
  counts['accounts.removed'] = gone.length;
  for (let i = 0; i < gone.length; i += RECONCILE_BATCH) {
    const uids = gone.slice(i, i + RECONCILE_BATCH);
    let done = false;
    for (let turn = 0; turn < 20 && !done; turn++) done = (await api.post<{ done: boolean }>('/v1/internal/accounts/reconcile', { uids })).done;
  }
}
