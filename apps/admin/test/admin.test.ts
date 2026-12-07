import { readFileSync } from 'node:fs';
import { AuthError, staticKeys } from '@coffee-db/auth';
import { createTestSigner, nowSeconds, type TestSigner } from '@coffee-db/auth/testing';
import { parse } from 'jsonc-parser';
import { beforeAll, describe, expect, it } from 'vitest';
import { createAdminWorker, handleAdmin, type AdminDeps, type AdminEnv } from '../src/handler.ts';

let signer: TestSigner;
let deps: AdminDeps;
const team = 'remembrew.cloudflareaccess.com';

beforeAll(async () => {
  signer = await createTestSigner('acc');
  const keys = staticKeys({ acc: signer.publicKey });
  deps = { accessKeys: () => keys };
});

const served: string[] = [];
const env = (ENV = 'dev'): AdminEnv => ({
  ENV,
  ACCESS_TEAM_DOMAIN: team,
  ACCESS_AUD: 'panel-aud',
  DB: {} as D1Database,
  ASSETS: {
    fetch(request) {
      served.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('<h1>panel</h1>'));
    },
  },
});

const token = (change: Record<string, unknown> = {}) =>
  signer.sign({ iss: `https://${team}`, aud: ['panel-aud'], email: 'x', iat: nowSeconds(), exp: nowSeconds() + 600, ...change });
const req = (path: string, headers: Record<string, string> = {}) => new Request(`https://admin.test${path}`, { headers });

describe('Cloudflare Access check', () => {
  it('serves the panel with a valid Access token and strict headers', async () => {
    const res = await handleAdmin(req('/', { 'Cf-Access-Jwt-Assertion': await token() }), env(), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('Content-Security-Policy')).not.toContain('unsafe-inline');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it.each([['/'], ['/index.html'], ['/v1/admin/queue']])('refuses %s without the Access header', async (path) => {
    served.length = 0;
    const res = await handleAdmin(req(path), env(), deps);
    expect(res.status).toBe(403);
    expect(served).toEqual([]);
  });

  it.each([
    ['another Access application', { aud: ['other'] }],
    ['another team', { iss: 'https://evil.cloudflareaccess.com' }],
    ['an expired token', { exp: nowSeconds() - 3600 }],
  ])('refuses %s', async (_name, change) => {
    const res = await handleAdmin(req('/', { 'Cf-Access-Jwt-Assertion': await token(change) }), env(), deps);
    expect(res.status).toBe(403);
  });

  it('refuses when Access is not configured', async () => {
    const unconfigured = { ...env(), ACCESS_AUD: '' };
    expect((await handleAdmin(req('/', { 'Cf-Access-Jwt-Assertion': await token() }), unconfigured, deps)).status).toBe(403);
  });

  it('refuses when the Access keys cannot be fetched', async () => {
    const down: AdminDeps = { accessKeys: () => ({ getKey: () => Promise.reject(new AuthError('down')) }) };
    expect((await handleAdmin(req('/', { 'Cf-Access-Jwt-Assertion': await token() }), env(), down)).status).toBe(403);
  });

  it('checks Access in prod and with an odd ENV; skips it only in local', async () => {
    expect((await handleAdmin(req('/'), env('prod'), deps)).status).toBe(403);
    expect((await handleAdmin(req('/'), env(''), deps)).status).toBe(403);
    expect((await handleAdmin(req('/'), env('local'), deps)).status).toBe(200);
  });

  it('has no /v1 routes yet (404 after the Access check)', async () => {
    const res = await handleAdmin(req('/v1/admin/queue', { 'Cf-Access-Jwt-Assertion': await token() }), env(), deps);
    expect(res.status).toBe(404);
  });

  it('answers 500 without details on unexpected errors', async () => {
    const broken = createAdminWorker({ accessKeys: () => ({ getKey: () => Promise.reject(new Error('secret')) }) });
    const res = (await broken.fetch!(req('/', { 'Cf-Access-Jwt-Assertion': await token() }) as never, env(), {} as never)) as unknown as Response;
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('wrangler.jsonc', () => {
  type Section = { vars: Record<string, string>; d1_databases: Array<{ binding: string; database_name: string }> };
  const config = parse(readFileSync(`${import.meta.dirname}/../wrangler.jsonc`, 'utf8')) as Section & {
    name: string;
    assets: { run_worker_first: unknown };
    env: Record<'dev' | 'prod', Section>;
  };

  it('runs the Worker before every file', () => {
    expect(config.name).toBe('coffee-db-admin');
    expect(config.assets.run_worker_first).toBe(true);
  });

  it.each(['dev', 'prod'] as const)('%s binds only the catalog DB, never LIBRARY', (name) => {
    expect(config.env[name].d1_databases).toEqual([expect.objectContaining({ binding: 'DB', database_name: `coffee-db-${name}` })]);
    expect(config.env[name].vars.ENV).toBe(name);
  });
});
