/**
 * Where the backups live: one GitHub release a day per environment in the
 * private repository coffee-db-backup-store, with the encrypted files as its
 * assets. Not Git commits: GitHub keeps old commits reachable even after a
 * force-push, while a deleted release takes its files with it. That is what
 * lets a backup really disappear after 30 days.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Manifest } from './backup.ts';
import { sha256 } from './files.ts';

const DAY = 24 * 60 * 60 * 1000;
/** The privacy policy says 30 days, and this runs once a day: the 29th is the last run in time. */
export const KEEP_MS = 29 * DAY;

type Env = 'dev' | 'prod';

/** `prod-2026-12-28-030412`: environment and UTC time. The API checks the same shape. */
const TAG = /^(dev|prod)-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})$/;

export const tagOf = (env: Env, at: number) => `${env}-${new Date(at).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}`;

/** When a backup was made, from its tag; null when it is not one of `env`. A release's `created_at` is the date of its commit, not its own. */
export function timeOf(env: Env, tag: string): number | null {
  const match = TAG.exec(tag);
  if (match === null || match[1] !== env) return null;
  const at = Date.parse(`${match[2]}T${match[3]}:${match[4]}:${match[5]}Z`);
  return Number.isNaN(at) ? null : at;
}

/** The backups the last report listed that should still be there and are not. */
export const missing = (env: Env, expected: readonly string[], kept: readonly string[], now: number) =>
  expected.filter((tag) => {
    const at = timeOf(env, tag);
    return at !== null && now - at <= KEEP_MS && !kept.includes(tag);
  });

export interface StoredBackup {
  id: number;
  tag: string;
  at: number;
  /** Never finished: an upload that failed half way. */
  draft: boolean;
}

export interface BackupStore {
  list(): Promise<StoredBackup[]>;
  /** Uploads the files of the manifest, checks them and only then publishes. */
  publish(folder: string, manifest: Manifest): Promise<StoredBackup>;
  remove(backup: StoredBackup): Promise<void>;
}

export class BackupStoreError extends Error {
  override readonly name = 'BackupStoreError';
}

export interface StoreOptions {
  env: Env;
  /** `owner/name`. */
  repository: string;
  /** Installation token of the GitHub App "Brewari backups". */
  token: string;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
}

interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  upload_url: string;
}

interface Asset {
  state: string;
  size: number;
  digest?: string | null;
}

const PAGE = 100;

export function createStore(options: StoreOptions): BackupStore {
  const { env, repository } = options;
  const fetcher = options.fetcher ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const base = `https://api.github.com/repos/${repository}`;

  /** What failed, never the answer: the logs of the job are public. */
  async function call(what: string, method: string, url: string, body?: string | Uint8Array<ArrayBuffer>, accepted: readonly number[] = []): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(url, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${options.token}`,
          'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
          'User-Agent': 'brewari-coffee-db-backups',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      throw new BackupStoreError(`${what}: no answer`);
    }
    if (!response.ok && !accepted.includes(response.status)) throw new BackupStoreError(`${what}: HTTP ${response.status}`);
    return response;
  }

  /** One more try after a pause, for what can be repeated safely. */
  async function twice<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch {
      await sleep(10_000);
      return action();
    }
  }

  async function list(): Promise<StoredBackup[]> {
    const found: StoredBackup[] = [];
    for (let page = 1; ; page++) {
      const releases = await twice(async () => (await (await call('List the backups', 'GET', `${base}/releases?per_page=${PAGE}&page=${page}`)).json()) as Release[]);
      for (const { id, tag_name: tag, draft } of releases) {
        const at = timeOf(env, tag);
        if (at !== null) found.push({ id, tag, at, draft });
      }
      if (releases.length < PAGE) return found.sort((a, b) => a.at - b.at);
    }
  }

  async function remove({ id, tag, draft }: StoredBackup): Promise<void> {
    // 404: the first try did delete it.
    await twice(() => call('Delete a backup', 'DELETE', `${base}/releases/${id}`, undefined, [404]));
    // The tag stays behind and only points to the README. A draft has none.
    if (!draft) await twice(() => call('Delete a tag', 'DELETE', `${base}/git/refs/tags/${tag}`, undefined, [404, 422]));
  }

  async function upload(folder: string, manifest: Manifest): Promise<StoredBackup> {
    const tag = tagOf(env, manifest.createdAt);
    const release = (await (await call('Create the backup', 'POST', `${base}/releases`, JSON.stringify({ tag_name: tag, name: tag, draft: true }))).json()) as Release;
    const stored = { id: release.id, tag, at: manifest.createdAt, draft: true };
    try {
      const uploads = release.upload_url.replace(/\{.*$/, '');
      for (const name of [...manifest.files.map((file) => file.name), 'manifest.json']) {
        const bytes = new Uint8Array(readFileSync(join(folder, name)));
        const asset = (await (await call(`Upload ${name}`, 'POST', `${uploads}?name=${name}`, bytes)).json()) as Asset;
        const same = asset.digest == null || asset.digest === `sha256:${sha256(bytes)}`;
        if (asset.state !== 'uploaded' || asset.size !== bytes.length || !same) throw new BackupStoreError(`Upload ${name}: it did not arrive whole`);
      }
      await call('Publish the backup', 'PATCH', `${base}/releases/${release.id}`, JSON.stringify({ draft: false }));
    } catch (error) {
      // Best effort: the next run also deletes the drafts it finds.
      await remove(stored).catch(() => undefined);
      throw error;
    }
    return { ...stored, draft: false };
  }

  return { list, remove, publish: (folder, manifest) => twice(() => upload(folder, manifest)) };
}

export interface Kept {
  /** Tags of the backups that are left, the new one included. */
  backups: string[];
  removed: number;
  /** An earlier backup is gone before its time. */
  lost: boolean;
}

/**
 * Publishes the new backup and then deletes the old ones, never the other way
 * round: if the backups stop, the last ones stay until somebody fixes it.
 */
export async function storeBackup(store: BackupStore, folder: string, manifest: Manifest, expected: readonly string[]): Promise<Kept> {
  const before = await store.list();
  const now = manifest.createdAt;
  const lost = missing(manifest.env, expected, before.filter((b) => !b.draft).map((b) => b.tag), now).length > 0;
  const added = await store.publish(folder, manifest);
  const old = before.filter((b) => b.draft || now - b.at > KEEP_MS);
  for (const backup of old) await store.remove(backup);
  return { backups: [...before.filter((b) => !old.includes(b)), added].map((b) => b.tag), removed: old.length, lost };
}
