import { existsSync, readFileSync } from 'node:fs';
import { AuthError, staticKeys } from '@coffee-db/auth';
import { createTestSigner, nowSeconds, type TestSigner } from '@coffee-db/auth/testing';
import { parse } from 'jsonc-parser';
import { beforeAll, describe, expect, it } from 'vitest';
import { createContentWorker, handleContent, type ContentEnv } from '../worker/handler.ts';
import { servePublished } from '../worker/published.ts';

let signer: TestSigner;
let deps: { appCheckKeys: ReturnType<typeof staticKeys> };

beforeAll(async () => {
  signer = await createTestSigner('ac');
  deps = { appCheckKeys: staticKeys({ ac: signer.publicKey }) };
});

const served: string[] = [];
const env = (ENV = 'dev'): ContentEnv => ({
  ENV,
  FIREBASE_PROJECT_NUMBER: '123',
  APP_CHECK_APPS: '1:123:android:app, 1:123:web:web',
  ASSETS: {
    fetch(request) {
      served.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('{"ok":true}', { headers: { 'Cache-Control': 'public, max-age=31536000' } }));
    },
  },
});

const token = (change: Record<string, unknown> = {}) =>
  signer.sign({
    iss: 'https://firebaseappcheck.googleapis.com/123',
    aud: ['projects/123', 'projects/remembrew-dev'],
    sub: '1:123:android:app',
    iat: nowSeconds(),
    exp: nowSeconds() + 3600,
    ...change,
  });

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(`https://content.test${path}`, { method, headers });

describe('/data/* (App Check)', () => {
  it('serves the file to an allowed app, privately cached', async () => {
    const res = await handleContent(get('/data/ping.json', { 'X-Firebase-AppCheck': await token() }), env(), deps);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":true}');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300');
  });

  it.each([['/data/ping.json'], ['/data/version.json'], ['/data/catalog/full.json.gz']])(
    'never serves %s without a token',
    async (path) => {
      served.length = 0;
      const res = await handleContent(get(path), env(), deps);
      expect(res.status).toBe(401);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(served).toEqual([]);
    },
  );

  it.each([
    ['another app', { sub: '1:123:android:other' }],
    ['another project', { iss: 'https://firebaseappcheck.googleapis.com/999', aud: ['projects/999'] }],
    ['an expired token', { exp: nowSeconds() - 7200 }],
  ])('refuses %s', async (_name, change) => {
    served.length = 0;
    const res = await handleContent(get('/data/ping.json', { 'X-Firebase-AppCheck': await token(change) }), env(), deps);
    expect(res.status).toBe(401);
    expect(served).toEqual([]);
  });

  it('refuses a garbage token and an empty header', async () => {
    expect((await handleContent(get('/data/ping.json', { 'X-Firebase-AppCheck': 'x.y.z' }), env(), deps)).status).toBe(401);
    expect((await handleContent(get('/data/ping.json', { 'X-Firebase-AppCheck': '' }), env(), deps)).status).toBe(401);
  });

  it('refuses when the App Check keys cannot be fetched', async () => {
    const down = { appCheckKeys: { getKey: () => Promise.reject(new AuthError('down')) } };
    expect((await handleContent(get('/data/ping.json', { 'X-Firebase-AppCheck': await token() }), env(), down)).status).toBe(401);
  });

  it('checks App Check in prod too, and with a missing or odd ENV', async () => {
    for (const name of ['prod', '', 'Local']) {
      expect((await handleContent(get('/data/ping.json'), env(name), deps)).status).toBe(401);
    }
  });

  it('skips App Check only in local', async () => {
    expect((await handleContent(get('/data/ping.json'), env('local'), deps)).status).toBe(200);
  });

  it('only allows GET and HEAD', async () => {
    expect((await handleContent(get('/data/ping.json', {}, 'POST'), env(), deps)).status).toBe(405);
  });
});

describe('published files (block 7)', () => {
  const paths = ['/data/version.json', '/data/coffees-1.json.gz', '/data/roasters-1.json.gz', '/data/patches/1-2.json.gz', '/img/a-0123456789/front.webp'];

  it.each(paths)('never serves %s without a token', async (path) => {
    served.length = 0;
    const res = await handleContent(get(path), env(), deps);
    expect(res.status).toBe(401);
    expect(served).toEqual([]);
  });

  it.each([
    [paths[0], 'private, no-cache'],
    [paths[1], 'private, max-age=31536000, immutable'],
    [paths[2], 'private, max-age=31536000, immutable'],
    [paths[3], 'private, max-age=31536000, immutable'],
    [paths[4], 'private, max-age=31536000, immutable'],
    ['/data/ping.json', 'private, max-age=300'],
  ])('serves %s with a token as %s', async (path, cache) => {
    const res = await handleContent(get(path as string, { 'X-Firebase-AppCheck': await token() }), env(), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(cache);
  });

  it('does not keep a missing file', async () => {
    const missing = { ...env(), ASSETS: { fetch: () => Promise.resolve(new Response('no', { status: 404 })) } };
    const res = await handleContent(get('/data/coffees-9.json.gz', { 'X-Firebase-AppCheck': await token() }), missing, deps);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('other paths', () => {
  it('fall through to the static files', async () => {
    served.length = 0;
    const res = await handleContent(get('/'), env(), deps);
    expect(res.status).toBe(200);
    expect(served).toEqual(['/']);
  });
});

describe('admin routes (block 3.5)', () => {
  it('are not code here: /v1/* goes to the static files, which have no v1 folder (404)', async () => {
    served.length = 0;
    await handleContent(get('/v1/admin/whoami'), env(), deps);
    expect(served).toEqual(['/v1/admin/whoami']);
    expect(existsSync(`${import.meta.dirname}/../public/v1`)).toBe(false);
    expect(existsSync(`${import.meta.dirname}/../src/pages/v1`)).toBe(false);
  });
});

describe('worker entry', () => {
  it('answers 500 without details on unexpected errors', async () => {
    const broken = createContentWorker({ appCheckKeys: { getKey: () => Promise.reject(new Error('secret')) } });
    const res = (await broken.fetch!(
      get('/data/ping.json', { 'X-Firebase-AppCheck': await token() }) as never,
      env(),
      {} as never,
    )) as unknown as Response;
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('the files for coffee-db-admin (service binding)', () => {
  it.each(['/data/version.json', '/img/a-1/front.webp'])('serves %s without a token', async (path) => {
    served.length = 0;
    expect((await servePublished(get(path), env())).status).toBe(200);
    expect(served).toEqual([path]);
  });

  it('serves nothing but the published files, and only to GET', async () => {
    served.length = 0;
    expect((await servePublished(get('/index.html'), env())).status).toBe(404);
    expect((await servePublished(get('/data/version.json', {}, 'POST'), env())).status).toBe(404);
    expect(served).toEqual([]);
  });
});

describe('wrangler.jsonc', () => {
  type Section = { vars: Record<string, string>; d1_databases?: unknown };
  const config = parse(readFileSync(`${import.meta.dirname}/../wrangler.jsonc`, 'utf8')) as Section & {
    name: string;
    assets: { directory: string; run_worker_first: string[] };
    env: Record<'dev' | 'prod', Section>;
  };

  it('runs the code before the files for every protected path (Part 0-A)', () => {
    expect(config.assets.run_worker_first).toEqual(['/data/*', '/img/*']);
  });

  it('has no D1 binding in any environment', () => {
    for (const section of [config, config.env.dev, config.env.prod]) expect(section.d1_databases).toBeUndefined();
  });

  it('sets ENV per environment and local only at the top level', () => {
    expect(config.name).toBe('coffee-db-content');
    expect(config.vars.ENV).toBe('local');
    expect(config.env.dev.vars.ENV).toBe('dev');
    expect(config.env.prod.vars.ENV).toBe('prod');
  });
});
