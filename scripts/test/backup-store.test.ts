import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEEP_MS, createStore, missing, storeBackup, tagOf, timeOf } from '../lib/backup-store.ts';
import type { Manifest } from '../lib/backup.ts';
import { sha256, writeFile } from '../lib/files.ts';
import { folder } from './fake.ts';

const DAY = 24 * 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 3, 4, 12);
const TOKEN = 'token-never-logged';

interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  upload_url: string;
  files: Map<string, Uint8Array>;
}

/** The part of GitHub's API the store uses. `fail` answers instead of it. */
class FakeGitHub {
  releases: Release[] = [];
  tags = new Set<string>();
  calls: string[] = [];
  fail: (call: string) => Response | undefined = () => undefined;
  asset: (answer: Record<string, unknown>) => Record<string, unknown> = (answer) => answer;
  private next = 1;

  add(tag: string, draft = false): Release {
    const id = this.next++;
    const release = { id, tag_name: tag, draft, upload_url: `https://uploads.github.com/repos/o/store/releases/${id}/assets{?name,label}`, files: new Map() };
    this.releases.push(release);
    if (!draft) this.tags.add(tag);
    return release;
  }

  fetcher = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const call = `${init.method} ${url.host} ${url.pathname.replace('/repos/o/store', '')}`;
    this.calls.push(call);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    const failure = this.fail(call);
    if (failure !== undefined) return failure;
    const [, , path = ''] = call.split(' ');
    const id = Number(/^\/releases\/(\d+)/.exec(path)?.[1]);
    const release = this.releases.find((r) => r.id === id);
    if (init.method === 'GET') {
      const size = Number(url.searchParams.get('per_page'));
      const page = Number(url.searchParams.get('page'));
      return Response.json(this.releases.slice((page - 1) * size, page * size));
    }
    if (path === '/releases') {
      const { tag_name: tag, draft } = JSON.parse(init.body as string) as Release;
      return Response.json(this.add(tag, draft), { status: 201 });
    }
    if (path.startsWith('/git/refs/tags/')) return new Response(null, { status: this.tags.delete(path.slice(15)) ? 204 : 422 });
    if (release === undefined) return new Response(null, { status: 404 });
    if (path.endsWith('/assets')) {
      const bytes = init.body as Uint8Array;
      release.files.set(url.searchParams.get('name') ?? '', bytes);
      return Response.json(this.asset({ state: 'uploaded', size: bytes.length, digest: `sha256:${sha256(bytes)}` }), { status: 201 });
    }
    if (init.method === 'DELETE') this.releases = this.releases.filter((r) => r !== release);
    else {
      release.draft = false;
      this.tags.add(release.tag_name);
    }
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({});
  };

  store = (env: 'dev' | 'prod' = 'prod') => createStore({ env, repository: 'o/store', token: TOKEN, fetcher: this.fetcher, sleep: async () => undefined });
  names = () => this.releases.map((r) => r.tag_name);
}

function made(at = NOW): { out: string; manifest: Manifest } {
  const out = folder();
  const files = ['catalog.json.gz.age', 'auth.json.gz.age'].map((name) => {
    writeFile(join(out, name), `secret ${name}`);
    return { name, bytes: 7 + name.length, sha256: '' };
  });
  const manifest: Manifest = { createdAt: at, env: 'prod', files, counts: {} };
  writeFile(join(out, 'manifest.json'), JSON.stringify(manifest));
  return { out, manifest };
}

describe('names of the backups', () => {
  it('goes from the time to the tag and back', () => {
    expect(tagOf('prod', NOW + 999)).toBe('prod-2026-12-28-030412');
    expect(timeOf('prod', 'prod-2026-12-28-030412')).toBe(NOW);
    expect(timeOf('dev', 'prod-2026-12-28-030412')).toBeNull();
    expect(timeOf('prod', 'v1.0')).toBeNull();
    expect(timeOf('prod', 'prod-2026-99-28-030412')).toBeNull();
  });

  it('misses only the ones that should still be there', () => {
    const recent = tagOf('prod', NOW - DAY);
    const old = tagOf('prod', NOW - KEEP_MS - 1000);
    expect(missing('prod', [old, recent], [recent], NOW)).toEqual([]);
    expect(missing('prod', [old, recent, 'other'], [], NOW)).toEqual([recent]);
  });
});

describe('storeBackup', () => {
  it('publishes the new one and deletes, for good, the ones over 29 days', async () => {
    const github = new FakeGitHub();
    const old = tagOf('prod', NOW - KEEP_MS - 1000);
    const limit = tagOf('prod', NOW - KEEP_MS);
    const otherEnv = tagOf('dev', NOW - 90 * DAY);
    for (const tag of [old, limit, otherEnv, 'v1.0']) github.add(tag);
    const { out, manifest } = made();

    expect(await storeBackup(github.store(), out, manifest, [old, limit])).toEqual({ backups: [limit, 'prod-2026-12-28-030412'], removed: 1, lost: false });
    expect(github.names()).toEqual([limit, otherEnv, 'v1.0', 'prod-2026-12-28-030412']);
    expect([...github.tags]).not.toContain(old);
    const stored = github.releases.at(-1);
    expect(stored?.draft).toBe(false);
    expect([...(stored?.files.keys() ?? [])]).toEqual(['catalog.json.gz.age', 'auth.json.gz.age', 'manifest.json']);
    expect(github.calls).toContain('POST uploads.github.com /releases/5/assets');
  });

  it('never keeps a backup more than 30 days when it runs every day', async () => {
    const github = new FakeGitHub();
    let expected: string[] = [];
    for (let day = 0; day < 40; day++) {
      // The cron does not start at the same second every day.
      const at = NOW + day * DAY + ((day * 37) % 60) * 60_000;
      const { out, manifest } = made(at);
      const kept = await storeBackup(github.store(), out, manifest, expected);
      expect(kept.lost).toBe(false);
      expected = kept.backups;
      expect(github.names()).toEqual(expected);
      for (const tag of expected) expect(at + DAY - (timeOf('prod', tag) ?? 0)).toBeLessThanOrEqual(30 * DAY + 60 * 60_000);
    }
    expect(expected.length).toBeGreaterThanOrEqual(29);
    expect(expected.length).toBeLessThanOrEqual(30);
  });

  it('deletes nothing when the new one cannot be stored', async () => {
    const github = new FakeGitHub();
    const old = tagOf('prod', NOW - 60 * DAY);
    github.add(old);
    github.fail = (call) => (call.includes('uploads.') ? new Response(null, { status: 502 }) : undefined);
    const { out, manifest } = made();
    await expect(storeBackup(github.store(), out, manifest, [])).rejects.toThrow('Upload catalog.json.gz.age: HTTP 502');
    expect(github.names()).toEqual([old]);
  });

  it('says when an earlier one is gone, also if only its draft is left', async () => {
    const github = new FakeGitHub();
    const yesterday = tagOf('prod', NOW - DAY);
    github.add(yesterday, true);
    const { out, manifest } = made();
    expect(await storeBackup(github.store(), out, manifest, [yesterday])).toEqual({ backups: ['prod-2026-12-28-030412'], removed: 1, lost: true });
    // A draft has no tag to delete.
    expect(github.calls.filter((call) => call.includes('/git/refs/'))).toEqual([]);
  });
});

describe('the store', () => {
  it('reads every page', async () => {
    const github = new FakeGitHub();
    for (let i = 0; i < 130; i++) github.add(tagOf('prod', NOW - i * DAY));
    const stored = await github.store().list();
    expect(stored).toHaveLength(130);
    expect(stored.at(-1)?.at).toBe(NOW);
  });

  it.each([
    ['cut', (answer: Record<string, unknown>) => ({ ...answer, size: 1 })],
    ['never finished', (answer: Record<string, unknown>) => ({ ...answer, state: 'starter' })],
    ['changed', (answer: Record<string, unknown>) => ({ ...answer, digest: 'sha256:0' })],
  ])('does not publish a file that arrives %s', async (_name, asset) => {
    const github = new FakeGitHub();
    github.asset = asset;
    const { out, manifest } = made();
    await expect(github.store().publish(out, manifest)).rejects.toThrow('did not arrive whole');
    expect(github.releases).toEqual([]);
  });

  it('starts again after one failure, and leaves no half backup', async () => {
    const github = new FakeGitHub();
    let failures = 1;
    github.fail = (call) => (call.startsWith('PATCH') && failures-- > 0 ? new Response(null, { status: 500 }) : undefined);
    // Without a digest the size is enough.
    github.asset = (answer) => ({ ...answer, digest: null });
    const { out, manifest } = made();
    expect((await github.store().publish(out, manifest)).tag).toBe('prod-2026-12-28-030412');
    expect(github.releases).toHaveLength(1);
    expect(github.releases[0]?.draft).toBe(false);
  });

  it('still says what failed when the half backup cannot be deleted', async () => {
    const github = new FakeGitHub();
    github.fail = (call) => (call.startsWith('DELETE') || call.startsWith('PATCH') ? new Response(null, { status: 500 }) : undefined);
    const { out, manifest } = made();
    await expect(github.store().publish(out, manifest)).rejects.toThrow('Publish the backup: HTTP 500');
  });

  it('takes a backup that is already gone as deleted, and fails on anything else', async () => {
    const github = new FakeGitHub();
    const gone = { id: 99, tag: tagOf('prod', NOW), at: NOW, draft: false };
    await expect(github.store().remove(gone)).resolves.toBeUndefined();
    github.fail = () => new Response('private answer', { status: 403 });
    await expect(github.store().remove(gone)).rejects.toThrow(/^Delete a backup: HTTP 403$/);
  });

  it('says nothing but the step when there is no network', async () => {
    const store = createStore({ env: 'prod', repository: 'o/store', token: TOKEN, sleep: async () => undefined, fetcher: async () => Promise.reject(new Error(TOKEN)) });
    await expect(store.list()).rejects.toThrow(/^List the backups: no answer$/);
  });
});
