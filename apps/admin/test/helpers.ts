/**
 * Harness of the admin routes: real ID token signatures, the real second
 * factor cookie, a real local D1 with the catalog migrations, and the kinds
 * of caller of block 3.5.
 */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { ADMIN_SESSION_COOKIE, createAdminSession, staticKeys } from '@coffee-db/auth';
import { createTestSigner, type TestSigner } from '@coffee-db/auth/testing';
import { newUuidV7, roasterNameKey } from '@coffee-db/core-ts';
import { createApp, type AdminDeps, type AdminEnv } from '../src/handler.ts';

export const PROJECT = 'remembrew-test';
export const ADMIN = 'admin-uid';
export const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
/** Milliseconds; tokens use the seconds of it. */
export const START = 1_765_300_000_000;

export type Caller = 'anonymous' | 'notAdmin' | 'unverified' | 'noSecondFactor' | 'staleLogin' | 'admin';
export const CALLERS: readonly Caller[] = ['anonymous', 'notAdmin', 'unverified', 'noSecondFactor', 'staleLogin', 'admin'];

export interface LogLine {
  route: string;
  status: number;
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

export interface CallInit {
  as?: Caller;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  ifMatch?: number;
}

export interface Harness {
  clock: { now: number };
  logs: LogLine[];
  call(method: string, path: string, init?: CallInit): Promise<Response>;
  lastLog(): LogLine;
}

let migrated = false;

export async function harness(change: Partial<AdminEnv> = {}): Promise<Harness> {
  if (!migrated) {
    await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
    migrated = true;
  }
  const signer: TestSigner = await createTestSigner('k');
  const clock = { now: START };
  const logs: LogLine[] = [];
  const seconds = () => Math.floor(clock.now / 1000);
  const deps: AdminDeps = {
    idTokenKeys: staticKeys({ k: signer.publicKey }),
    now: seconds,
    nowMs: () => clock.now,
    log: (line) => logs.push(line as unknown as LogLine),
  };
  const testEnv: AdminEnv = {
    ...(env as unknown as AdminEnv),
    ENV: 'dev',
    FIREBASE_PROJECT_ID: PROJECT,
    ADMIN_UIDS: ADMIN,
    ADMIN_TOTP_SECRET: SECRET,
    TOTP_LIMIT: { limit: () => Promise.resolve({ success: true }) } as unknown as RateLimit,
    ...change,
  };
  const app = createApp(deps);

  async function headersFor(caller: Caller): Promise<Record<string, string>> {
    if (caller === 'anonymous') return {};
    const uid = caller === 'notAdmin' ? 'someone' : ADMIN;
    const token = await signer.sign({
      iss: `https://securetoken.google.com/${PROJECT}`,
      aud: PROJECT,
      sub: uid,
      iat: seconds() - 10,
      exp: seconds() + 3600,
      auth_time: caller === 'staleLogin' ? seconds() - 13 * 3600 : seconds() - 60,
      email: `${uid}@example.com`,
      email_verified: caller !== 'unverified',
      firebase: { sign_in_provider: 'google.com' },
    });
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (caller !== 'noSecondFactor') {
      // Earned 13 h ago for staleLogin would be expired: the cookie is always fresh.
      headers.Cookie = `${ADMIN_SESSION_COOKIE}=${await createAdminSession(SECRET, uid, 'dev', seconds())}`;
    }
    return headers;
  }

  return {
    clock,
    logs,
    async call(method, path, init = {}) {
      const headers: Record<string, string> = { ...(await headersFor(init.as ?? 'admin')), ...(init.headers ?? {}) };
      if (init.ifMatch !== undefined) headers['If-Match'] = String(init.ifMatch);
      let body = init.body;
      if (init.json !== undefined) {
        body = JSON.stringify(init.json);
        headers['Content-Type'] ??= 'application/json';
      }
      return app.request(`https://admin.test${path}`, { method, headers, ...(body === undefined ? {} : { body }) }, testEnv);
    },
    lastLog() {
      const line = logs.at(-1);
      if (line === undefined) throw new Error('No log line');
      return line;
    },
  };
}

/** Raw SQL for fixtures only. */
export async function sql(statement: string, ...params: unknown[]): Promise<void> {
  await env.DB.prepare(statement).bind(...params).run();
}

export async function row<T = Record<string, unknown>>(statement: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(statement).bind(...params).first<T>();
}

export async function rows<T = Record<string, unknown>>(statement: string, ...params: unknown[]): Promise<T[]> {
  return (await env.DB.prepare(statement).bind(...params).all<T>()).results;
}

let counter = 0;
const nextTime = () => START - 10_000_000 + ++counter * 10;

export async function roasterFixture(options: { status?: 'pending' | 'approved'; name?: string } = {}): Promise<string> {
  const at = nextTime();
  const id = newUuidV7(at);
  const name = options.name ?? `Fixture Roaster ${counter}`;
  await sql(
    'INSERT INTO roasters (id, name, name_key, status, coffee_count, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
    id,
    name,
    roasterNameKey(name),
    options.status ?? 'approved',
    at,
    at,
  );
  return id;
}

export interface CoffeeFixture {
  id: string;
  roaster: string;
  updatedAt: number;
}

/** A coffee in any state, with an author (counted as pending if pending), a package and optionally a barcode. */
export async function coffeeFixture(
  options: { status?: string; author?: string | null; roaster?: string; barcode?: string; name?: string; process?: string; discontinued?: boolean } = {},
): Promise<CoffeeFixture> {
  const roaster = options.roaster ?? (await roasterFixture());
  const at = nextTime();
  const id = newUuidV7(at);
  const author = options.author === undefined ? `author-${counter}` : options.author;
  const status = options.status ?? 'pending';
  const name = options.name ?? `Fixture coffee ${counter}`;
  if (author !== null) {
    await sql(
      'INSERT INTO users (uid, created_at, pending_count) VALUES (?, ?, ?) ON CONFLICT (uid) DO UPDATE SET pending_count = pending_count + excluded.pending_count',
      author,
      at,
      status === 'pending' ? 1 : 0,
    );
  }
  const nameKey = name.toLowerCase();
  await sql(
    "INSERT INTO coffees (id, name, roaster_id, composition, status, created_by, created_via, created_at, updated_at, name_key, dedupe_key, merged_into) VALUES (?, ?, ?, 'singleOrigin', ?, ?, 'app', ?, ?, ?, ?, NULL)",
    id,
    name,
    roaster,
    status,
    author,
    at,
    at,
    nameKey,
    `${roaster}|${nameKey}`,
  );
  if (options.discontinued) await sql('UPDATE coffees SET discontinued = 1 WHERE id = ?', id);
  await sql("INSERT INTO coffee_origins (coffee_id, position, country_code, process) VALUES (?, 0, 'ET', ?)", id, options.process ?? 'natural');
  await sql("INSERT INTO coffee_packages (coffee_id, position, weight_g, form, barcode) VALUES (?, 0, 250, 'wholeBean', ?)", id, options.barcode ?? null);
  if (options.barcode !== undefined) await sql('INSERT INTO barcodes (barcode, coffee_id) VALUES (?, ?)', options.barcode, id);
  return { id, roaster, updatedAt: at };
}

let submissions = 0;

/** A valid coffee as the panel sends it; `change` overrides fields. */
export function coffeeBody(change: Record<string, unknown> = {}): Record<string, unknown> {
  submissions += 1;
  return {
    id: newUuidV7(START - 5_000_000 + submissions),
    name: `Kenya Nyeri ${submissions}`,
    roaster: { name: 'Admin Roasters' },
    composition: 'singleOrigin',
    origins: [{ countryCode: 'KE', region: 'Nyeri', process: 'washed', varieties: ['SL28'] }],
    packages: [{ weightG: 250, form: 'wholeBean' }],
    ...change,
  };
}

/** A WebP header of the given size (VP8L): real enough for readWebpInfo. */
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

export async function stat(key: string): Promise<number> {
  return (await row<{ value: number }>('SELECT value FROM stats WHERE key = ?', key))?.value ?? 0;
}
