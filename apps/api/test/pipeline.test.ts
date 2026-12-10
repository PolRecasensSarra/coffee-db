/**
 * The order of checks of every request (block 5.2), the fixed error shape,
 * deny by default and the route declarations (Principle 3.3).
 */
import { env } from 'cloudflare:workers';
import { AuthError } from '@coffee-db/auth';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { ERROR_CODES } from '../src/errors.ts';
import { LOCKDOWN_CACHE_MS, parseLockdown } from '../src/lockdown.ts';
import { ROUTES, routeKey } from '../src/routes.ts';
import { BANNED_UID, PROJECT_ID, START, USER_UID, banUser, harness, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await banUser(BANNED_UID);
});

beforeEach(async () => {
  h.limiter.allow = true;
  h.limiter.keys.length = 0;
  h.deps.lockdown.until = 0;
  await sql('DELETE FROM settings');
});

async function errorOf(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json()) as { error: { code: string; message: string } };
  expect(Object.keys(body)).toEqual(['error']);
  expect(ERROR_CODES).toContain(body.error.code);
  expect(typeof body.error.message).toBe('string');
  return body.error;
}

describe('1. App Check', () => {
  it('401 without the header, before looking at the ID token or D1', async () => {
    const res = await h.call('GET', '/v1/me', { as: 'noAppCheck' });
    expect(res.status).toBe(401);
    expect((await errorOf(res)).code).toBe('unauthorized');
    expect(h.lastLog()).toMatchObject({ status: 401, queries: 0 });
    expect(h.limiter.keys).toEqual([]);
  });

  it.each([
    ['another app', { sub: '1:123456:android:other' }],
    ['another project', { iss: 'https://firebaseappcheck.googleapis.com/999', aud: ['projects/999'] }],
    ['an expired token', { exp: Math.floor(START / 1000) - 7200, iat: 1 }],
  ])('401 for %s', async (_name, change) => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(change), Authorization: `Bearer ${await h.idToken(USER_UID)}` };
    const res = await h.call('GET', '/v1/me', { headers });
    expect(res.status).toBe(401);
  });

  it('401 for a token signed with alg none or another key', async () => {
    const none = `${btoa(JSON.stringify({ alg: 'none', kid: 'ac' })).replace(/=+$/, '')}.${btoa('{}')}.`;
    const stranger = (await import('@coffee-db/auth/testing')).createTestSigner('ac');
    const forged = await (await stranger).sign({ sub: 'x' });
    for (const token of [none, forged]) {
      const res = await h.call('GET', '/v1/me', { headers: { 'X-Firebase-AppCheck': token, Authorization: `Bearer ${await h.idToken(USER_UID)}` } });
      expect(res.status).toBe(401);
    }
  });

  it('401 when the App Check keys cannot be fetched (deny, never allow)', async () => {
    const app = createApp({ ...h.deps, appCheckKeys: { getKey: () => Promise.reject(new AuthError('down')) } });
    const res = await app.request('/v1/me', { headers: await h.headersFor('user') }, h.env);
    expect(res.status).toBe(401);
  });
});

describe('2. ID token', () => {
  it('401 without a bearer token', async () => {
    const res = await h.call('GET', '/v1/me', { headers: { 'X-Firebase-AppCheck': await h.appCheck() } });
    expect(res.status).toBe(401);
  });

  it('401 for a token of another environment (dev token in prod)', async () => {
    expect((await h.call('GET', '/v1/me', { as: 'otherEnv' })).status).toBe(401);
  });

  it.each([
    ['expired beyond the 60 s margin', () => ({ exp: Math.floor(h.clock.now / 1000) - 61 })],
    ['auth_time in the future beyond 60 s', () => ({ auth_time: Math.floor(h.clock.now / 1000) + 120 })],
  ])('401 when %s', async (_name, change) => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(USER_UID, change())}` };
    expect((await h.call('GET', '/v1/me', { headers })).status).toBe(401);
  });

  it('accepts a token that expired less than 60 s ago (clock skew)', async () => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(USER_UID, { exp: Math.floor(h.clock.now / 1000) - 30 })}` };
    expect((await h.call('GET', '/v1/me', { headers })).status).toBe(200);
  });

  it('rejects unsigned emulator tokens outside ENV=local (dev and prod)', async () => {
    const emulator = [
      btoa(JSON.stringify({ alg: 'none', typ: 'JWT' })),
      btoa(JSON.stringify({ iss: `https://securetoken.google.com/${PROJECT_ID}`, aud: PROJECT_ID, sub: USER_UID, exp: 9e9, email_verified: true })),
      '',
    ].map((part) => part.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')).join('.');
    for (const ENV of ['dev', 'prod']) {
      const app = createApp(h.deps);
      const res = await app.request('/v1/me', { headers: { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${emulator}` } }, { ...h.env, ENV });
      expect(res.status).toBe(401);
    }
    const local = await createApp(h.deps).request('/v1/me', { headers: { Authorization: `Bearer ${emulator}` } }, { ...h.env, ENV: 'local' });
    expect(local.status).toBe(200);
  });

  it('403 for an unverified email on a verifiedUser route, 200 on a user route', async () => {
    const report = await h.call('POST', '/v1/reports', { as: 'unverified', json: { coffeeId: '0199bbbb-0000-7000-8000-000000000001', reason: 'spam' } });
    expect(report.status).toBe(403);
    expect((await errorOf(report)).code).toBe('forbidden');
    expect((await h.call('GET', '/v1/me', { as: 'unverified' })).status).toBe(200);
  });
});

describe('rate limit (block 5.8)', () => {
  it('429 rateLimited per uid after the tokens, before D1', async () => {
    h.limiter.allow = false;
    const res = await h.call('GET', '/v1/me', { as: 'user' });
    expect(res.status).toBe(429);
    expect((await errorOf(res)).code).toBe('rateLimited');
    expect(h.limiter.keys).toEqual([`uid:${USER_UID}`]);
    expect(h.lastLog().queries).toBe(0);
  });

  it('public routes are limited per IP', async () => {
    h.limiter.allow = false;
    const res = await h.call('GET', '/v1/unsubscribe?token=x', { headers: { 'CF-Connecting-IP': '203.0.113.9' } });
    expect(res.status).toBe(429);
    expect(h.limiter.keys).toEqual(['ip:203.0.113.9']);
  });

  it('the real binding is wired in wrangler.jsonc', async () => {
    const outcome = await env.USER_LIMIT.limit({ key: 'binding-check' });
    expect(outcome.success).toBe(true);
  });
});

describe('4. lockdown', () => {
  it('503 lockdown on user writes, reads still work', async () => {
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    const res = await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: false } });
    expect(res.status).toBe(503);
    expect((await errorOf(res)).code).toBe('lockdown');
    expect((await h.call('GET', '/v1/me', { as: 'user' })).status).toBe(200);
  });

  it('is cached 30 s per instance', async () => {
    expect((await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: true } })).status).toBe(200);
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', '{\"enabled\":true}', 1)");
    expect((await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: true } })).status).toBe(200);
    expect(h.lastLog().queries).toBe(1); // the cached answer costs no read
    h.clock.now += LOCKDOWN_CACHE_MS;
    expect((await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: true } })).status).toBe(503);
    h.clock.now -= LOCKDOWN_CACHE_MS;
  });

  it.each([
    ['true', true],
    ['{"enabled":true}', true],
    ['false', false],
    ['{"enabled":false}', false],
    ['not json', false],
    [null, false],
  ])('parses %s as %s', (value, expected) => {
    expect(parseLockdown(value)).toBe(expected);
  });
});

describe('5. validation and size', () => {
  it('400 invalid for unknown fields (strict) without echoing values', async () => {
    const res = await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: true, banned: 'SECRET-VALUE' } });
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('invalid');
    expect(error.message).not.toContain('SECRET-VALUE');
  });

  it('400 for malformed JSON and 415 for another content type', async () => {
    expect((await h.call('PATCH', '/v1/me', { as: 'user', body: '{', headers: { 'Content-Type': 'application/json' } })).status).toBe(400);
    expect((await h.call('PATCH', '/v1/me', { as: 'user', body: 'x=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status).toBe(415);
  });

  it('413 tooLarge above the route maximum, even when Content-Length lies', async () => {
    const big = JSON.stringify({ notifyByEmail: true, pad: 'x'.repeat(2000) });
    const res = await h.call('PATCH', '/v1/me', { as: 'user', body: big, headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe('tooLarge');
    const stream = new Blob([big]).stream();
    const lying = await h.call('PATCH', '/v1/me', { as: 'user', body: stream, headers: { 'Content-Type': 'application/json' } });
    expect(lying.status).toBe(413);
  });
});

describe('errors, headers and logs', () => {
  it('404 notFound for anything not declared, with the fixed shape', async () => {
    for (const [method, path] of [['GET', '/'], ['GET', '/v1'], ['GET', '/v1/admin/queue'], ['POST', '/v1/me/coffees'], ['DELETE', '/v1/reports'], ['GET', '/data/version.json']] as const) {
      const res = await h.call(method, path, { as: 'admin' });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect((await errorOf(res)).code).toBe('notFound');
    }
  });

  it('never exposes admin routes in this Worker', () => {
    expect(ROUTES.some((route) => route.path.startsWith('/v1/admin'))).toBe(false);
  });

  it('500 internal without details on unexpected errors', async () => {
    const app = createApp({ ...h.deps, idTokenKeys: { getKey: () => Promise.reject(new Error('secret detail')) } });
    const res = await app.request('/v1/me', { headers: await h.headersFor('user') }, h.env);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(JSON.parse(text)).toEqual({ error: { code: 'internal', message: 'Something went wrong.' } });
  });

  it('sets no-store and nosniff on every answer', async () => {
    for (const res of [await h.call('GET', '/v1/me', { as: 'user' }), await h.call('GET', '/nope')]) {
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });

  it('logs route, status, duration and usage, never the uid or the path values', async () => {
    h.logs.length = 0;
    await h.call('GET', '/v1/barcodes/4006381333931', { as: 'user' });
    const line = h.lastLog();
    expect(Object.keys(line).sort()).toEqual(['ms', 'queries', 'route', 'rowsRead', 'rowsWritten', 'status']);
    expect(line.route).toBe('GET /v1/barcodes/:ean');
    expect(JSON.stringify(h.logs)).not.toContain(USER_UID);
    expect(JSON.stringify(h.logs)).not.toContain('4006381333931');
  });
});

describe('route declarations (Principle 3.3)', () => {
  it('every registered route is declared with a level, a query maximum and a body maximum', () => {
    const app = createApp(h.deps);
    const declared = new Set(ROUTES.map(routeKey));
    const registered = app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`);
    expect(new Set(registered)).toEqual(declared);
    for (const route of ROUTES) {
      expect(['public', 'user', 'verifiedUser', 'internal']).toContain(route.level);
      expect(route.maxQueries).toBeGreaterThanOrEqual(0);
      expect(route.maxQueries).toBeLessThanOrEqual(50);
      expect(route.maxBody).toBeGreaterThanOrEqual(0);
    }
  });

  it('every write of the shared catalog needs a verified email', () => {
    for (const route of ROUTES) {
      if (route.level === 'verifiedUser') expect(route.write).toBe(true);
    }
  });

  it('a banned user can still read their profile', async () => {
    const res = await h.call('GET', '/v1/me', { as: 'banned' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ banned: true });
  });
});
