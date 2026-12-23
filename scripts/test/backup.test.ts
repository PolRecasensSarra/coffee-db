import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { RESTORE_TABLES, type BackupRow } from '@coffee-db/db/restore';
import { Decrypter, Encrypter, generateIdentity, identityToRecipient } from 'age-encryption';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Api, ApiState } from '../lib/api.ts';
import { goneAccounts, hashesMissing, listAuthUsers, signupSpike, type AuthUser } from '../lib/auth.ts';
import { backup, type BackupOptions, type Manifest } from '../lib/backup.ts';
import { listFiles, sha256, stableJson } from '../lib/files.ts';
import { headOf, isAncestor } from '../lib/git.ts';
import { forImport, identityOf, prepareRestore } from '../lib/restore.ts';
import { folder } from './fake.ts';

let identity: string;
let recipient: string;
beforeAll(async () => {
  identity = await generateIdentity();
  recipient = await identityToRecipient(identity);
});

const NOW = Date.UTC(2026, 11, 11, 4);
const SECRET = 'secret-name@example.invalid';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });

function repo(): string {
  const dir = folder();
  git(dir, 'init', '--quiet');
  writeFileSync(join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '--quiet', '-m', 'start');
  return dir;
}

/** Export pages of 2 rows over made-up tables. */
class FakeApi implements Api {
  tables: Record<string, BackupRow[]> = {};
  reconciled: string[][] = [];
  head: string | null = null;
  pending = 0;

  constructor() {
    for (const db of ['catalog', 'library'] as const) for (const table of RESTORE_TABLES[db]) this.tables[`${db}.${table}`] = [];
    this.tables['catalog.users'] = [{ uid: 'u1' }, { uid: 'u2' }, { uid: 'u3' }];
    this.tables['library.items'] = [{ uid: 'u1', id: 'a' }, { uid: 'u9', id: 'b' }];
  }

  async get<T>(path: string): Promise<T> {
    const url = new URL(path, 'https://api.test');
    if (url.pathname.endsWith('/state')) return { backupsHead: this.head } as Partial<ApiState> as T;
    const rows = this.tables[`${url.searchParams.get('db')}.${url.searchParams.get('table')}`] ?? [];
    const at = Number(url.searchParams.get('cursor') || 0);
    return { items: rows.slice(at, at + 2), cursor: String(at + 2), more: at + 2 < rows.length } as T;
  }

  async post<T>(_path: string, body: unknown): Promise<T> {
    this.reconciled.push((body as { uids: string[] }).uids);
    return { done: this.pending-- <= 0 } as T;
  }
}

const account = (uid: string, more: Partial<AuthUser> = {}): AuthUser => ({
  localId: uid,
  email: SECRET,
  createdAt: String(NOW - 30 * 24 * 3600 * 1000),
  passwordHash: 'aGFzaA==',
  salt: 'c2FsdA==',
  lastLoginAt: '5',
  providerUserInfo: [{ providerId: 'password' }],
  ...more,
});

const auth = (users: AuthUser[]) => async () => Response.json({ users });

async function run(api: FakeApi, out: string, users: AuthUser[], more: Partial<BackupOptions> = {}) {
  const lines: string[] = [];
  const result = await backup({
    api,
    env: 'dev',
    out,
    recipient,
    project: 'p',
    token: 't',
    fetcher: auth(users),
    now: () => NOW,
    log: (line) => lines.push(line),
    ...more,
  });
  return { result, lines };
}

async function open(out: string, name: string) {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return JSON.parse(gunzipSync(await decrypter.decrypt(readFileSync(join(out, name)))).toString('utf8')) as { tables: Record<string, BackupRow[]>; users: AuthUser[] };
}

describe('backup', () => {
  it('encrypts every table and account, with a manifest without data', async () => {
    const api = new FakeApi();
    const out = repo();
    const users = [account('u1'), account('u2'), account('u3')];
    const { result, lines } = await run(api, out, users);

    expect(listFiles(out).filter((f) => !f.startsWith('.git/'))).toEqual(['README.md', 'auth.json.gz.age', 'catalog.json.gz.age', 'library-000.json.gz.age', 'manifest.json']);
    expect((await open(out, 'catalog.json.gz.age')).tables.users).toEqual(api.tables['catalog.users']);
    expect((await open(out, 'library-000.json.gz.age')).tables.items).toEqual(api.tables['library.items']);
    expect((await open(out, 'auth.json.gz.age')).users).toEqual(users);
    expect(result.counts).toMatchObject({ 'catalog.users': 3, 'library.items': 2, 'auth.users': 3, 'accounts.removed': 1 });
    expect(result.alerts).toEqual([]);
    expect(api.reconciled).toEqual([['u9']]);

    const manifest = readFileSync(join(out, 'manifest.json'), 'utf8');
    for (const secret of ['u1', 'u9', SECRET, 'aGFzaA']) {
      expect(manifest).not.toContain(`"${secret}`);
      expect(lines.join('\n')).not.toContain(secret);
    }
  });

  it('cuts the library in parts and removes the ones left over', async () => {
    const api = new FakeApi();
    api.tables['library.items'] = Array.from({ length: 9 }, (_, i) => ({ uid: 'u1', id: `item-${i}`, data: 'x'.repeat(50) }));
    const out = repo();
    await run(api, out, [account('u1'), account('u2'), account('u3')], { partBytes: 200 });
    const parts = listFiles(out).filter((f) => f.startsWith('library-'));
    expect(parts.length).toBeGreaterThan(2);
    const rows = [];
    for (const part of parts) rows.push(...((await open(out, part)).tables.items ?? []));
    expect(rows).toEqual(api.tables['library.items']);
    await run(api, out, [account('u1'), account('u2'), account('u3')]);
    expect(listFiles(out).filter((f) => f.startsWith('library-'))).toEqual(['library-000.json.gz.age']);
  });

  it('replaces the uncompressed files of earlier days, and is much smaller', async () => {
    const api = new FakeApi();
    api.tables['library.items'] = Array.from({ length: 500 }, (_, i) => ({ uid: 'u1', id: `item-${i}`, data: '{"name":"Guji","roast":"light"}' }));
    const out = repo();
    writeFileSync(join(out, 'library-000.json.age'), 'old');
    await run(api, out, [account('u1'), account('u2'), account('u3')]);
    const { files } = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest;
    expect(listFiles(out).filter((f) => f.startsWith('library-'))).toEqual(['library-000.json.gz.age']);
    const plain = Buffer.byteLength(stableJson({ tables: { items: api.tables['library.items'] } }));
    expect(files.find((f) => f.name.startsWith('library-'))?.bytes).toBeLessThan(plain / 4);
  });

  it('says when the history of the last backup is gone', async () => {
    const api = new FakeApi();
    const out = repo();
    api.head = headOf(out);
    expect(isAncestor(out, api.head)).toBe(true);
    expect((await run(api, out, [account('u1'), account('u2'), account('u3')])).result.alerts).toEqual([]);
    api.head = 'a'.repeat(40);
    expect((await run(api, out, [account('u1'), account('u2'), account('u3')])).result.alerts).toEqual(['backup_history']);
  });

  it('removes nothing when Auth answers too little', async () => {
    const api = new FakeApi();
    expect((await run(api, repo(), [])).result.alerts).toEqual(['reconcile_blocked']);
    api.tables['catalog.users'] = Array.from({ length: 20 }, (_, i) => ({ uid: `gone-${i}` }));
    expect((await run(api, repo(), [account('u1')])).result.alerts).toEqual(['reconcile_blocked']);
    expect(api.reconciled).toEqual([]);
  });

  it('calls again until the removal says done, in batches of 50', async () => {
    const api = new FakeApi();
    api.pending = 1;
    const users = Array.from({ length: 2000 }, (_, i) => account(`kept-${i}`));
    api.tables['catalog.users'] = [...users.map((u) => ({ uid: u.localId })), ...Array.from({ length: 60 }, (_, i) => ({ uid: `gone-${i}` }))];
    api.tables['library.items'] = [];
    await run(api, repo(), users);
    expect(api.reconciled.map((batch) => batch.length)).toEqual([50, 50, 10]);
  });
});

describe('accounts', () => {
  it('lists every page', async () => {
    const seen: string[] = [];
    const users = await listAuthUsers('p', 'tok', async (url, init) => {
      seen.push(url);
      expect(init?.headers).toEqual({ Authorization: 'Bearer tok' });
      return Response.json(url.includes('nextPageToken') ? { users: [account('b')] } : { users: [account('a')], nextPageToken: 'n 2' });
    });
    expect(users.map((u) => u.localId)).toEqual(['a', 'b']);
    expect(seen[1]).toContain('&nextPageToken=n%202');
    await expect(listAuthUsers('p', 't', async () => new Response(null, { status: 403 }))).rejects.toThrow('HTTP 403');
    await expect(listAuthUsers('p', 't', async () => Response.json({}))).resolves.toEqual([]);
  });

  it('notices password hashes that Google did not send', () => {
    expect(hashesMissing([account('a', { passwordHash: undefined })])).toBe(true);
    expect(hashesMissing([account('a', { passwordHash: Buffer.from('REDACTED').toString('base64') })])).toBe(true);
    expect(hashesMissing([account('a')])).toBe(false);
    expect(hashesMissing([account('a', { passwordHash: undefined, providerUserInfo: [{ providerId: 'google.com' }] })])).toBe(false);
  });

  it('notices many sign-ups at once', () => {
    const made = (count: number, days: number) => Array.from({ length: count }, (_, i) => account(`${days}-${i}`, { createdAt: String(NOW - days * 24 * 3600 * 1000 - 1000) }));
    expect(signupSpike(made(9, 0), NOW)).toBe(false);
    expect(signupSpike(made(10, 0), NOW)).toBe(true);
    expect(signupSpike([...made(10, 0), ...made(35, 3)], NOW)).toBe(false);
    expect(signupSpike([...made(51, 0), ...made(700, 3)], NOW)).toBe(true);
    expect(signupSpike([{ localId: 'x' }], NOW)).toBe(false);
  });

  it('keeps up to 5 % or 5 accounts as normal', () => {
    const stored = new Set(Array.from({ length: 6 }, (_, i) => `u${i}`));
    expect(goneAccounts(stored, [account('u0')])).toHaveLength(5);
    expect(goneAccounts(stored, [account('other')])).toBeNull();
    expect(goneAccounts(new Set(), [])).toEqual([]);
  });
});

describe('restore', () => {
  it('writes the SQL and the accounts from a backup', async () => {
    const api = new FakeApi();
    const out = repo();
    await run(api, out, [account('u1'), account('u2'), account('u3')]);
    const to = folder();
    const { manifest, files } = await prepareRestore({ env: 'dev', from: out, to, identity: identityOf(`# public key: ${recipient}\n${identity}\n`) });
    expect(manifest.counts['catalog.users']).toBe(3);
    expect(readFileSync(files.catalog, 'utf8')).toContain("INSERT INTO users (uid) VALUES ('u1'), ('u2'), ('u3');\n");
    expect(readFileSync(files.library, 'utf8')).toContain('DELETE FROM items;');
    const imported = JSON.parse(readFileSync(files.auth, 'utf8')) as ReturnType<typeof forImport>;
    expect(imported.users[0]).toMatchObject({ localId: 'u1', passwordHash: 'aGFzaA==', lastSignedInAt: '5' });
    expect(imported.users[0]).not.toHaveProperty('lastLoginAt');
    expect(existsSync(files.auth)).toBe(true);
  });

  it('still opens the backups from before they were compressed', async () => {
    const api = new FakeApi();
    api.tables['library.items'] = [{ uid: 'u1', id: 'cafè' }];
    const now = repo();
    await run(api, now, [account('u1'), account('u2'), account('u3')]);
    const manifest = JSON.parse(readFileSync(join(now, 'manifest.json'), 'utf8')) as Manifest;

    // The same day as it was written then: `.json.age`, encrypted as plain JSON.
    const old = folder();
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    const files: Manifest['files'] = [];
    for (const file of manifest.files) {
      const name = file.name.replace('.gz', '');
      const bytes = await encrypter.encrypt(stableJson(await open(now, file.name)));
      writeFileSync(join(old, name), bytes);
      files.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
    }
    writeFileSync(join(old, 'manifest.json'), JSON.stringify({ ...manifest, files }));

    const restored = await Promise.all([now, old].map((from) => prepareRestore({ env: 'dev', from, to: folder(), identity })));
    for (const kind of ['catalog', 'library', 'auth'] as const) {
      const [compressed, plain] = restored.map((r) => readFileSync(r.files[kind], 'utf8'));
      expect(plain).toBe(compressed);
    }
    expect(readFileSync(restored[1]!.files.library, 'utf8')).toContain("'cafè'");
  });

  it('refuses a backup of the other environment', async () => {
    const out = repo();
    await run(new FakeApi(), out, [account('u1'), account('u2'), account('u3')]);
    const to = folder();
    await expect(prepareRestore({ env: 'prod', from: out, to, identity })).rejects.toThrow('comes from dev, not from prod');
    expect(listFiles(to)).toEqual([]);
  });

  it('refuses a changed file, odd names, a missing accounts file and a file without a key', async () => {
    const out = repo();
    await run(new FakeApi(), out, [account('u1')]);
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest;
    const save = (files: Manifest['files']) => writeFileSync(join(out, 'manifest.json'), JSON.stringify({ ...manifest, files }));
    const again = () => prepareRestore({ env: 'dev', from: out, to: folder(), identity });

    save(manifest.files.filter((f) => f.name !== 'auth.json.gz.age'));
    await expect(again()).rejects.toThrow('accounts');
    save([{ name: '../x', bytes: 1, sha256: '' }]);
    await expect(again()).rejects.toThrow('Unexpected file');
    save(manifest.files.map((f) => ({ ...f, sha256: 'bad' })));
    await expect(again()).rejects.toThrow('manifest describes');
    expect(() => identityOf('# nothing')).toThrow('private key');
    expect(forImport([{ localId: 'a' }]).users).toEqual([{ localId: 'a' }]);
  });
});
