/**
 * Test harness: real RSA signatures for App Check, ID tokens and GitHub
 * OIDC, a real local D1 with the migrations, and the user types of block 5
 * ("Hecho cuando"): anonymous, no App Check, unverified, user, author,
 * banned, admin and a token from another environment.
 */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { staticKeys } from '@coffee-db/auth';
import { newUuidV7 } from '@coffee-db/core-ts';
import { createTestSigner, type TestSigner } from '@coffee-db/auth/testing';
import { createApp, type ApiDeps, type Env } from '../src/app.ts';
import { newLockdownCache } from '../src/lockdown.ts';

export const PROJECT_ID = 'remembrew-test';
export const PROJECT_NUMBER = '123456';
export const APP_ID = '1:123456:android:abc';
export const ADMIN_UID = 'admin-uid';
export const BANNED_UID = 'banned-uid';
export const AUTHOR_UID = 'author-uid';
export const USER_UID = 'user-uid';
export const UNSUBSCRIBE_SECRET = 'unsubscribe-secret-for-tests-0123456789';
export const REPO = 'PolRecasensSarra/coffee-db';
export const START = 1_765_200_000_000;
export const FIREBASE_API_KEY = 'test-web-api-key';

export type UserType = 'anonymous' | 'noAppCheck' | 'otherEnv' | 'unverified' | 'user' | 'author' | 'banned' | 'admin';
export const USER_TYPES: readonly UserType[] = ['anonymous', 'noAppCheck', 'otherEnv', 'unverified', 'user', 'author', 'banned', 'admin'];

export interface LogLine {
  route: string;
  status: number;
  ms: number;
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

export interface CallInit {
  as?: UserType;
  headers?: Record<string, string>;
  json?: unknown;
  body?: BodyInit;
  form?: FormData;
}

export interface Harness {
  deps: ApiDeps;
  env: Env;
  clock: { now: number };
  limiter: { allow: boolean; keys: string[] };
  logs: LogLine[];
  /** The fake Identity Toolkit: what it was sent and what it answers. */
  auth: { calls: Array<{ url: string; key: string; idToken: string }>; status: number; body: string };
  signers: { appCheck: TestSigner; idToken: TestSigner; github: TestSigner };
  appCheck(change?: Record<string, unknown>): Promise<string>;
  idToken(uid: string, change?: Record<string, unknown>): Promise<string>;
  github(change?: Record<string, unknown>): Promise<string>;
  headersFor(type: UserType): Promise<Record<string, string>>;
  call(method: string, path: string, init?: CallInit): Promise<Response>;
  lastLog(): LogLine;
}

let migrated = false;

export async function migrate(): Promise<void> {
  if (migrated) return;
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
  await applyD1Migrations(env.PHOTOS, env.PHOTOS_MIGRATIONS);
  migrated = true;
}

const UID_OF: Partial<Record<UserType, string>> = {
  unverified: 'unverified-uid',
  user: USER_UID,
  author: AUTHOR_UID,
  banned: BANNED_UID,
  admin: ADMIN_UID,
  otherEnv: USER_UID,
  noAppCheck: USER_UID,
};

export async function harness(overrides: Partial<Env> = {}): Promise<Harness> {
  await migrate();
  const appCheckSigner = await createTestSigner('ac');
  const idTokenSigner = await createTestSigner('id');
  const githubSigner = await createTestSigner('gh');
  const clock = { now: START };
  const limiter = { allow: true, keys: [] as string[] };
  const logs: LogLine[] = [];
  const auth: Harness['auth'] = { calls: [], status: 200, body: '{}' };
  const seconds = () => Math.floor(clock.now / 1000);

  const deps: ApiDeps = {
    githubKeys: staticKeys({ gh: githubSigner.publicKey }),
    appCheckKeys: staticKeys({ ac: appCheckSigner.publicKey }),
    idTokenKeys: staticKeys({ id: idTokenSigner.publicKey }),
    now: () => clock.now,
    log: (line) => logs.push(line as unknown as LogLine),
    lockdown: newLockdownCache(),
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      const sent = JSON.parse(String(init?.body ?? '{}')) as { idToken: string };
      auth.calls.push({ url: String(input), key: headers.get('X-Goog-Api-Key') ?? '', idToken: sent.idToken });
      return new Response(auth.body, { status: auth.status });
    },
  };
  const testEnv: Env = {
    ...(env as unknown as Env),
    ENV: 'dev',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_PROJECT_NUMBER: PROJECT_NUMBER,
    APP_CHECK_APPS: `${APP_ID},1:123456:web:def`,
    GITHUB_REPOSITORY: REPO,
    GITHUB_OIDC_WORKFLOWS: 'internal-ping.yml,publish.yml,daily.yml,lockdown.yml',
    ADMIN_UIDS: ADMIN_UID,
    UNSUBSCRIBE_SECRET,
    FIREBASE_API_KEY,
    USER_LIMIT: {
      limit: async ({ key }: { key: string }) => {
        limiter.keys.push(key);
        return { success: limiter.allow };
      },
    } as unknown as RateLimit,
    ...overrides,
  };
  const app = createApp(deps);

  const h: Harness = {
    deps,
    env: testEnv,
    clock,
    limiter,
    logs,
    auth,
    signers: { appCheck: appCheckSigner, idToken: idTokenSigner, github: githubSigner },
    appCheck: (change = {}) =>
      appCheckSigner.sign({
        iss: `https://firebaseappcheck.googleapis.com/${PROJECT_NUMBER}`,
        aud: [`projects/${PROJECT_NUMBER}`, `projects/${PROJECT_ID}`],
        sub: APP_ID,
        iat: seconds(),
        exp: seconds() + 3600,
        ...change,
      }),
    idToken: (uid, change = {}) =>
      idTokenSigner.sign({
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        aud: PROJECT_ID,
        sub: uid,
        iat: seconds(),
        exp: seconds() + 3600,
        auth_time: seconds() - 60,
        email: `${uid}@example.com`,
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
        ...change,
      }),
    github: (change = {}) =>
      githubSigner.sign({
        iss: 'https://token.actions.githubusercontent.com',
        aud: 'coffee-db-api-dev',
        iat: seconds(),
        exp: seconds() + 300,
        repository: REPO,
        ref: 'refs/heads/main',
        job_workflow_ref: `${REPO}/.github/workflows/internal-ping.yml@refs/heads/main`,
        ...change,
      }),
    async headersFor(type) {
      if (type === 'anonymous') return {};
      const uid = UID_OF[type] as string;
      const headers: Record<string, string> = {};
      if (type !== 'noAppCheck') headers['X-Firebase-AppCheck'] = await h.appCheck();
      const change: Record<string, unknown> =
        type === 'unverified'
          ? { email_verified: false }
          : type === 'otherEnv'
            ? { iss: 'https://securetoken.google.com/remembrew-prod', aud: 'remembrew-prod' }
            : {};
      headers.Authorization = `Bearer ${await h.idToken(uid, change)}`;
      return headers;
    },
    async call(method, path, init = {}) {
      const headers: Record<string, string> = { ...(init.as ? await h.headersFor(init.as) : {}), ...(init.headers ?? {}) };
      let body: BodyInit | undefined = init.body ?? init.form;
      if (init.json !== undefined) {
        body = JSON.stringify(init.json);
        headers['Content-Type'] ??= 'application/json';
      }
      return app.request(`https://api.test${path}`, { method, headers, ...(body === undefined ? {} : { body }) }, testEnv);
    },
    lastLog() {
      const line = logs.at(-1);
      if (line === undefined) throw new Error('No log line');
      return line;
    },
  };
  return h;
}

/** Raw SQL on the library D1, for test fixtures only. */
export async function librarySql(statement: string, ...params: unknown[]): Promise<void> {
  await env.LIBRARY.prepare(statement).bind(...params).run();
}

export async function libraryRows<T>(statement: string, ...params: unknown[]): Promise<T[]> {
  return (await env.LIBRARY.prepare(statement).bind(...params).all<T>()).results;
}

/** Raw SQL on the photos D1, for test fixtures only. */
export async function photosRun(statement: string, ...params: unknown[]): Promise<void> {
  await env.PHOTOS.prepare(statement).bind(...params).run();
}

export async function photosAll<T>(statement: string, ...params: unknown[]): Promise<T[]> {
  return (await env.PHOTOS.prepare(statement).bind(...params).all<T>()).results;
}

/** Raw SQL for test fixtures only (the app goes through packages/db). */
export async function sql(statement: string, ...params: unknown[]): Promise<void> {
  await env.DB.prepare(statement).bind(...params).run();
}

export async function row<T>(statement: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(statement).bind(...params).first<T>();
}

let fixture = 0;

/** A roaster + a coffee sent by `author`, with status and an optional barcode. */
export async function coffeeFixture(options: { author?: string | null; status?: string; barcode?: string } = {}): Promise<string> {
  fixture += 1;
  const n = fixture.toString(16).padStart(12, '0');
  const roaster = `0199aaaa-0000-7000-8000-${n}`;
  const id = `0199bbbb-0000-7000-8000-${n}`;
  const author = options.author === undefined ? AUTHOR_UID : options.author;
  if (author !== null) await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, ?)', author, START);
  await sql(
    "INSERT INTO roasters (id, name, name_key, status, created_at, updated_at) VALUES (?, 'Fixture roaster', ?, 'approved', ?, ?)",
    roaster,
    `fixture roaster ${n}`,
    START,
    START,
  );
  const status = options.status ?? 'approved';
  await sql(
    "INSERT INTO coffees (id, name, roaster_id, composition, status, created_by, created_via, created_at, updated_at, name_key, dedupe_key, merged_into) VALUES (?, 'Fixture', ?, 'singleOrigin', ?, ?, 'app', ?, ?, ?, ?, NULL)",
    id,
    roaster,
    status === 'merged' ? 'approved' : status,
    author,
    START + fixture,
    START + fixture,
    `fixture ${n}`,
    `${roaster}|fixture ${n}`,
  );
  if (options.barcode !== undefined) await sql('INSERT INTO barcodes (barcode, coffee_id) VALUES (?, ?)', options.barcode, id);
  return id;
}

/** A GitHub OIDC token from one of the repository's workflows on main. */
export function workflowClaims(file: string): Record<string, unknown> {
  return { job_workflow_ref: `${REPO}/.github/workflows/${file}@refs/heads/main` };
}

export async function banUser(uid: string): Promise<void> {
  await sql('INSERT INTO users (uid, created_at, banned) VALUES (?, ?, 1) ON CONFLICT (uid) DO UPDATE SET banned = 1', uid, START);
}

/** A WebP header of the given size (VP8L), padded to `bytes`. Real enough for the API, which only reads the header. */
export function webp(width = 800, height = 600, bytes = 64): Uint8Array {
  const payloadLength = Math.max(bytes - 20, 5);
  const out = new Uint8Array(20 + payloadLength);
  const text = (at: number, value: string) => [...value].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
  const u32 = (at: number, value: number) => new DataView(out.buffer).setUint32(at, value, true);
  text(0, 'RIFF');
  u32(4, out.length - 8);
  text(8, 'WEBP');
  text(12, 'VP8L');
  u32(16, payloadLength);
  out[20] = 0x2f;
  u32(21, ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14));
  return out;
}

let submissionClock = START - 1_000_000;

/** A valid coffee submission with a fresh id; `change` overrides fields (undefined removes). */
export function submission(change: Record<string, unknown> = {}): Record<string, unknown> {
  submissionClock += 1;
  const n = submissionClock;
  const base: Record<string, unknown> = {
    id: newUuidV7(n),
    name: `Ethiopia Guji ${n}`,
    roaster: { name: 'Matrix Roasters' },
    composition: 'singleOrigin',
    origins: [{ countryCode: 'ET', region: 'Guji', process: 'natural', varieties: ['Heirloom'] }],
    packages: [{ weightG: 250, form: 'wholeBean' }],
  };
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base;
}

/** The multipart body of POST /v1/coffees. */
export function coffeeForm(coffee: unknown, photos: { front?: Uint8Array; back?: Uint8Array } = {}): FormData {
  const form = new FormData();
  form.set('coffee', JSON.stringify(coffee));
  for (const side of ['front', 'back'] as const) {
    const photo = photos[side];
    if (photo !== undefined) form.set(side, new File([photo], `${side}.webp`, { type: 'image/webp' }));
  }
  return form;
}
