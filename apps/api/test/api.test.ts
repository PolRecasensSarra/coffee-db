import { applyD1Migrations, createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { AuthError, staticKeys } from '@coffee-db/auth';
import { createTestSigner, nowSeconds, type TestSigner } from '@coffee-db/auth/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, createApp, createWorker, type ApiDeps } from '../src/app.ts';

const repo = 'PolRecasensSarra/coffee-db';
let signer: TestSigner;
let deps: ApiDeps;

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
  signer = await createTestSigner('gh');
  deps = { githubKeys: staticKeys({ gh: signer.publicKey }) };
});

const claims = (change: Record<string, unknown> = {}) => ({
  iss: 'https://token.actions.githubusercontent.com',
  aud: 'coffee-db-api-local',
  iat: nowSeconds(),
  exp: nowSeconds() + 300,
  repository: repo,
  ref: 'refs/heads/main',
  job_workflow_ref: `${repo}/.github/workflows/internal-ping.yml@refs/heads/main`,
  ...change,
});

async function ping(headers: Record<string, string> = {}, method = 'GET') {
  return createApp(deps).request('/v1/internal/ping', { method, headers }, env);
}

describe('GET /v1/internal/ping', () => {
  it('answers 200 with both databases for the allowed workflow', async () => {
    const res = await ping({ Authorization: `Bearer ${await signer.sign(claims())}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, env: 'local', catalog: 'catalog', library: 'library' });
  });

  it('answers 401 without a token', async () => {
    const res = await ping();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it.each([
    ['another workflow', { job_workflow_ref: `${repo}/.github/workflows/ci.yml@refs/heads/main` }],
    ['a token for another environment', { aud: 'coffee-db-api-prod' }],
    ['another branch', { ref: 'refs/heads/feature' }],
    ['a fork', { repository: 'someone/coffee-db' }],
    ['an expired token', { exp: nowSeconds() - 3600 }],
  ])('answers 401 for %s', async (_name, change) => {
    const res = await ping({ Authorization: `Bearer ${await signer.sign(claims(change))}` });
    expect(res.status).toBe(401);
  });

  it('answers 401 for a token signed by an unknown key', async () => {
    const stranger = await createTestSigner('gh');
    const res = await ping({ Authorization: `Bearer ${await stranger.sign(claims())}` });
    expect(res.status).toBe(401);
  });

  it('answers 401 for a non-bearer header', async () => {
    expect((await ping({ Authorization: 'Basic abc' })).status).toBe(401);
  });

  it('answers 401 when the GitHub keys cannot be fetched (deny, never allow)', async () => {
    const app = createApp({ githubKeys: { getKey: () => Promise.reject(new AuthError('down')) } });
    const res = await app.request('/v1/internal/ping', { headers: { Authorization: `Bearer ${await signer.sign(claims())}` } }, env);
    expect(res.status).toBe(401);
  });

  it('answers 500 without internal details on unexpected errors', async () => {
    const app = createApp({ githubKeys: { getKey: () => Promise.reject(new Error('secret detail')) } });
    const res = await app.request('/v1/internal/ping', { headers: { Authorization: `Bearer ${await signer.sign(claims())}` } }, env);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('deny by default', () => {
  it.each([['/'], ['/v1'], ['/v1/internal/other'], ['/v1/admin/queue'], ['/data/version.json']])(
    '%s is 404',
    async (path) => {
      const res = await createApp(deps).request(path, {}, env);
      expect([401, 404]).toContain(res.status);
      if (!path.startsWith('/v1/internal/')) expect(res.status).toBe(404);
    },
  );

  it('POST to the ping route is not allowed even with a valid token', async () => {
    const res = await ping({ Authorization: `Bearer ${await signer.sign(claims())}` }, 'POST');
    expect(res.status).toBe(404);
  });

  // Block 3.5: admin routes only exist in coffee-db-admin.
  it.each(['GET', 'POST', 'DELETE'])('has no admin route for %s, even with a bearer token', async (method) => {
    for (const path of ['/v1/admin/session', '/v1/admin/whoami', '/v1/admin/coffees/x']) {
      const res = await createApp(deps).request(path, { method, headers: { Authorization: `Bearer ${await signer.sign(claims())}` } }, env);
      expect(res.status).toBe(404);
    }
    expect(ROUTES.some((route) => route.path.startsWith('/v1/admin'))).toBe(false);
  });

  it('every route declares its level', () => {
    for (const route of ROUTES) expect(route.level).toBeTruthy();
  });
});

describe('worker entry', () => {
  it('serves fetch through the app', async () => {
    const worker = createWorker(deps);
    const ctx = createExecutionContext();
    const res = await worker.fetch!(new Request('https://api.test/nope') as never, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
  });

  it('runs the cron without throwing and without touching the API', async () => {
    const worker = createWorker(deps);
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: '*/10 * * * *' }), env, ctx);
    await waitOnExecutionContext(ctx);
  });
});
