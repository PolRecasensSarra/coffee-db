import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { AuthError } from '@coffee-db/auth';
import { createTestSigner } from '@coffee-db/auth/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp, createWorker, type ApiDeps } from '../src/app.ts';
import { REPO, harness, type Harness } from './helpers.ts';

let h: Harness;
let deps: ApiDeps;

beforeAll(async () => {
  h = await harness();
  deps = h.deps;
});

async function ping(headers: Record<string, string> = {}, method = 'GET') {
  return h.call(method, '/v1/internal/ping', { headers });
}

describe('GET /v1/internal/ping', () => {
  it('answers 200 with both databases for the allowed workflow', async () => {
    const res = await ping({ Authorization: `Bearer ${await h.github()}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, env: 'dev', catalog: 'catalog', library: 'library' });
  });

  it('answers 401 without a token', async () => {
    const res = await ping();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });

  it.each([
    ['another workflow', { job_workflow_ref: `${REPO}/.github/workflows/ci.yml@refs/heads/main` }],
    ['a token for another environment', { aud: 'coffee-db-api-prod' }],
    ['another branch', { ref: 'refs/heads/feature' }],
    ['a fork', { repository: 'someone/coffee-db' }],
    ['an expired token', { exp: 1 }],
  ])('answers 401 for %s', async (_name, change) => {
    const res = await ping({ Authorization: `Bearer ${await h.github(change)}` });
    expect(res.status).toBe(401);
  });

  it('answers 401 for a token signed by an unknown key', async () => {
    const stranger = await createTestSigner('gh');
    const res = await ping({ Authorization: `Bearer ${await stranger.sign({ iss: 'https://token.actions.githubusercontent.com' })}` });
    expect(res.status).toBe(401);
  });

  it('answers 401 for a non-bearer header, and for a user ID token', async () => {
    expect((await ping({ Authorization: 'Basic abc' })).status).toBe(401);
    expect((await ping(await h.headersFor('admin'))).status).toBe(401);
  });

  it('answers 401 when the GitHub keys cannot be fetched (deny, never allow)', async () => {
    const app = createApp({ ...deps, githubKeys: { getKey: () => Promise.reject(new AuthError('down')) } });
    const res = await app.request('/v1/internal/ping', { headers: { Authorization: `Bearer ${await h.github()}` } }, h.env);
    expect(res.status).toBe(401);
  });

  it('POST to the ping route does not exist even with a valid token', async () => {
    const res = await ping({ Authorization: `Bearer ${await h.github()}` }, 'POST');
    expect(res.status).toBe(404);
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
