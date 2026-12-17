import { readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { ADMIN_SESSION_COOKIE, createAdminSession, staticKeys, totpCode } from '@coffee-db/auth';
import { createTestSigner, nowSeconds, type TestSigner } from '@coffee-db/auth/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, createApp, createWorker, guard, panelCsp, type AdminDeps, type AdminEnv } from '../src/handler.ts';

const POL = 'pol-uid';
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const PROJECT = 'remembrew-dev';
const NOW = nowSeconds();

let signer: TestSigner;
let deps: AdminDeps;
const served: string[] = [];

beforeAll(async () => {
  signer = await createTestSigner('k');
  deps = { idTokenKeys: staticKeys({ k: signer.publicKey }), now: () => NOW, nowMs: () => NOW * 1000, log: () => undefined };
});

function makeEnv(change: Partial<AdminEnv> = {}, limited = false): AdminEnv {
  return {
    ENV: 'dev',
    DB: {} as D1Database,
    FIREBASE_PROJECT_ID: PROJECT,
    FIREBASE_API_KEY: 'public-key',
    FIREBASE_APP_ID: '1:888:web:admin',
    ADMIN_UIDS: `someone-else,${POL}`,
    ADMIN_TOTP_SECRET: SECRET,
    TOTP_LIMIT: { limit: () => Promise.resolve({ success: !limited }) },
    ASSETS: {
      fetch(request) {
        served.push(new URL(request.url).pathname);
        return Promise.resolve(new Response('<h1>panel</h1>', { headers: { 'Cache-Control': 'public, max-age=3600' } }));
      },
    },
    ...change,
  };
}

const claims = (change: Record<string, unknown> = {}) => ({
  iss: `https://securetoken.google.com/${PROJECT}`,
  aud: PROJECT,
  sub: POL,
  iat: NOW - 10,
  exp: NOW + 3600,
  auth_time: NOW - 3600,
  email: 'pol@example.com',
  email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
  ...change,
});

const idToken = async (change: Record<string, unknown> = {}) => signer.sign(claims(change));
const cookie = async (uid = POL, env = 'dev') => `${ADMIN_SESSION_COOKIE}=${await createAdminSession(SECRET, uid, env, NOW)}`;

interface Call {
  method?: string;
  token?: string | null;
  cookie?: string;
  body?: unknown;
  env?: AdminEnv;
  app?: ReturnType<typeof createApp>;
}

async function call(path: string, options: Call = {}) {
  const headers: Record<string, string> = {};
  if (options.token !== null) headers.Authorization = `Bearer ${options.token ?? (await idToken())}`;
  if (options.cookie !== undefined) headers.Cookie = options.cookie;
  const init: RequestInit = { method: options.method ?? 'GET', headers };
  if (options.body !== undefined) init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  return (options.app ?? createApp(deps)).request(`https://admin.test${path}`, init, options.env ?? makeEnv());
}

const codeBody = async (offset = 0) => ({ code: await totpCode(SECRET, NOW + offset) });

describe('who can call the admin API (requireAdmin, block 3.5)', () => {
  const denied: Array<[string, () => Promise<Call>, number]> = [
    ['no token', async () => ({ token: null }), 401],
    ['a garbage token', async () => ({ token: 'abc.def.ghi' }), 401],
    ['a normal user', async () => ({ token: await idToken({ sub: 'normal-user' }) }), 403],
    ['another uid that looks alike', async () => ({ token: await idToken({ sub: `${POL}x` }) }), 403],
    ["Pol's uid with an unverified email", async () => ({ token: await idToken({ email_verified: false }) }), 403],
    ["Pol's uid from another project (prod token in dev)", async () => ({ token: await idToken({ iss: 'https://securetoken.google.com/remembrew-prod', aud: 'remembrew-prod' }) }), 401],
    ['an expired token', async () => ({ token: await idToken({ exp: NOW - 3600 }) }), 401],
    ['a token signed by another key', async () => ({ token: await (await createTestSigner('k')).sign(claims()) }), 401],
    ['an admin cookie without a token', async () => ({ token: null, cookie: await cookie() }), 401],
    ['a normal user with a stolen admin cookie', async () => ({ token: await idToken({ sub: 'normal-user' }), cookie: await cookie() }), 403],
    ['Pol when ADMIN_UIDS is missing', async () => ({ env: makeEnv({ ADMIN_UIDS: undefined }), cookie: await cookie() }), 403],
  ];

  for (const route of ROUTES) {
    it.each(denied)(`${route.method} ${route.path}: denies %s`, async (_name, make, status) => {
      const options = await make();
      const res = await call(route.path, { method: route.method, ...(route.method === 'POST' ? { body: await codeBody() } : {}), ...options });
      expect(res.status).toBe(status);
      expect(res.headers.get('Set-Cookie')).toBeNull();
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    });
  }

  it('denies a body that claims a role (unknown field → 400), even for Pol', async () => {
    const res = await call('/v1/admin/session', { method: 'POST', body: { ...(await codeBody()), role: 'admin' } });
    expect(res.status).toBe(400);
    expect(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('refuses a normal user sending role: admin before reading the body', async () => {
    const token = await idToken({ sub: 'normal-user', admin: true, role: 'admin' });
    const res = await call('/v1/admin/session', { method: 'POST', token, body: { code: '000000', role: 'admin' } });
    expect(res.status).toBe(403);
  });

  it('ignores admin-looking claims in the token: only ADMIN_UIDS counts', async () => {
    const token = await idToken({ sub: 'normal-user', admin: true, role: 'admin' });
    const res = await call('/v1/admin/whoami', { token, cookie: await cookie('normal-user') });
    expect(res.status).toBe(403);
  });
});

describe('second factor (6-digit code, replaces Cloudflare Access)', () => {
  it('admin routes ask for it when the cookie is missing', async () => {
    const res = await call('/v1/admin/whoami');
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'second_factor_required' });
  });

  it('the right code sets a 12 h, HttpOnly, SameSite=Strict, __Host- cookie that opens the admin API', async () => {
    const res = await call('/v1/admin/session', { method: 'POST', body: await codeBody() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, expiresIn: 43200 });
    const setCookie = res.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toMatch(/^__Host-admin-2fa=v1\./);
    for (const part of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Max-Age=43200']) expect(setCookie).toContain(part);
    expect(setCookie).not.toContain('Domain=');

    const whoami = await call('/v1/admin/whoami', { cookie: setCookie.split(';')[0] ?? '' });
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toEqual({ uid: POL, admin: true, recentLogin: true });
  });

  it('accepts one step of clock drift', async () => {
    expect((await call('/v1/admin/session', { method: 'POST', body: await codeBody(-30) })).status).toBe(200);
  });

  it('refuses a wrong or old code', async () => {
    const current = await totpCode(SECRET, NOW);
    const wrong = String((Number(current) + 1) % 1_000_000).padStart(6, '0');
    for (const body of [{ code: wrong }, await codeBody(-120)]) {
      const res = await call('/v1/admin/session', { method: 'POST', body });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'wrong_code' });
      expect(res.headers.get('Set-Cookie')).toBeNull();
    }
  });

  it.each([
    ['not JSON', 'code=123456'],
    ['an array', ['123456']],
    ['a number', { code: 123456 }],
    ['no code', {}],
    ['a huge body', { code: 'x'.repeat(500) }],
  ])('answers 400 for %s', async (_name, body) => {
    expect((await call('/v1/admin/session', { method: 'POST', body })).status).toBe(400);
  });

  it('rate limits code attempts (429)', async () => {
    const res = await call('/v1/admin/session', { method: 'POST', body: await codeBody(), env: makeEnv({}, true) });
    expect(res.status).toBe(429);
  });

  it('denies everyone when the TOTP secret is not configured (503, never allows)', async () => {
    const env = makeEnv({ ADMIN_TOTP_SECRET: undefined });
    expect((await call('/v1/admin/session', { method: 'POST', body: { code: '123456' }, env })).status).toBe(503);
    expect((await call('/v1/admin/whoami', { cookie: await cookie(), env })).status).toBe(503);
  });

  it('refuses a cookie for another uid, another environment or a forged one', async () => {
    for (const value of [await cookie('someone-else'), await cookie(POL, 'prod'), `${ADMIN_SESSION_COOKIE}=v1.x.1.y`]) {
      expect((await call('/v1/admin/whoami', { cookie: value })).status).toBe(401);
    }
  });

  it('refuses the cookie once 12 h have passed', async () => {
    const later = NOW + 12 * 3600;
    const res = await call('/v1/admin/whoami', {
      app: createApp({ ...deps, now: () => later }),
      token: await idToken({ iat: later - 10, exp: later + 3600, auth_time: later - 60 }),
      cookie: await cookie(),
    });
    expect(res.status).toBe(401);
  });

  it('DELETE /v1/admin/session clears the cookie', async () => {
    const res = await call('/v1/admin/session', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});

describe('destructive actions need a sign-in younger than 12 h (auth_time)', () => {
  // Block 5 adds the real destructive routes; this mounts one with the real guard.
  const app = () => createApp(deps, (a) => a.delete('/v1/admin/test-destroy', guard(deps, 'adminRecent'), (c) => c.json({ ok: true })));

  it('allows a sign-in from 1 hour ago', async () => {
    const res = await call('/v1/admin/test-destroy', { method: 'DELETE', app: app(), cookie: await cookie() });
    expect(res.status).toBe(200);
  });

  it.each([
    ['12 hours ago', NOW - 12 * 3600],
    ['13 hours ago', NOW - 13 * 3600],
    ['3 days ago', NOW - 3 * 86400],
  ])('denies a sign-in from %s', async (_name, authTime) => {
    const res = await call('/v1/admin/test-destroy', { method: 'DELETE', app: app(), cookie: await cookie(), token: await idToken({ auth_time: authTime }) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'recent_login_required' });
  });

  it('still checks the token, the admin uid and the second factor first', async () => {
    expect((await call('/v1/admin/test-destroy', { method: 'DELETE', app: app(), token: null })).status).toBe(401);
    expect((await call('/v1/admin/test-destroy', { method: 'DELETE', app: app(), token: await idToken({ sub: 'normal-user' }), cookie: await cookie() })).status).toBe(403);
    expect((await call('/v1/admin/test-destroy', { method: 'DELETE', app: app() })).status).toBe(401);
  });

  it('whoami tells the panel when a new sign-in is needed', async () => {
    const res = await call('/v1/admin/whoami', { cookie: await cookie(), token: await idToken({ auth_time: NOW - 13 * 3600 }) });
    expect(await res.json()).toEqual({ uid: POL, admin: true, recentLogin: false });
  });
});

describe('routes', () => {
  it('every admin route lives under /v1/admin/ and declares a level', () => {
    expect(ROUTES.length).toBeGreaterThan(0);
    for (const route of ROUTES) {
      expect(route.path.startsWith('/v1/admin/')).toBe(true);
      expect(['adminToken', 'admin', 'adminRecent']).toContain(route.level);
    }
  });

  it.each([['/v1/admin/nothing'], ['/v1/internal/ping'], ['/v1/me'], ['/v1/admin/whoami/extra']])('%s does not exist (404, no file served)', async (path) => {
    served.length = 0;
    const res = await call(path, { cookie: await cookie() });
    expect(res.status).toBe(404);
    expect(served).toEqual([]);
  });

  it('serves the public Firebase config of the admin app', async () => {
    const res = await call('/config.json', { token: null });
    expect(await res.json()).toEqual({ apiKey: 'public-key', authDomain: `${PROJECT}.firebaseapp.com`, projectId: PROJECT, appId: '1:888:web:admin', googleClientId: '' });
  });

  it('serves the panel with a strict CSP that only allows Google sign-in', async () => {
    const res = await call('/', { token: null });
    expect(res.status).toBe(200);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toBe(panelCsp(PROJECT));
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("img-src 'self' blob:;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain(`frame-src https://${PROJECT}.firebaseapp.com`);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('*');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it('only allows GET and HEAD on the panel', async () => {
    expect((await call('/', { method: 'POST', token: null })).status).toBe(405);
    expect((await call('/', { method: 'HEAD', token: null })).status).toBe(200);
  });

  it('answers 500 without details on unexpected errors', async () => {
    const worker = createWorker({ ...deps, idTokenKeys: { getKey: () => Promise.reject(new Error('secret detail')) } });
    const request = new Request('https://admin.test/v1/admin/whoami', { headers: { Authorization: `Bearer ${await idToken()}` } });
    const res = await worker.fetch!(request as Request<unknown, IncomingRequestCfProperties>, makeEnv(), {} as ExecutionContext);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('wrangler.jsonc', () => {
  type Section = {
    vars: Record<string, string>;
    d1_databases: Array<{ binding: string; database_name: string }>;
    ratelimits: Array<{ name: string; namespace_id: string; simple: { limit: number; period: number } }>;
  };
  const config = parse(readFileSync(`${import.meta.dirname}/../wrangler.jsonc`, 'utf8')) as Section & {
    name: string;
    assets: { run_worker_first: unknown };
    env: Record<'dev' | 'prod', Section>;
  };
  const projects = { dev: ['remembrew-dev', '1:888389064916:web:'], prod: ['remembrew-prod', '1:887961926994:web:'] } as const;

  it('runs the Worker before every file, so every response gets the headers', () => {
    expect(config.name).toBe('coffee-db-admin');
    expect(config.assets.run_worker_first).toBe(true);
  });

  it.each(['dev', 'prod'] as const)('%s reads the published files of its own content Worker', (name) => {
    expect((config.env[name] as unknown as { services: unknown }).services).toEqual([
      { binding: 'CONTENT', service: `coffee-db-content-${name}`, entrypoint: 'PublishedFiles' },
    ]);
  });

  it.each(['dev', 'prod'] as const)('%s binds only the catalog DB, never LIBRARY', (name) => {
    expect(config.env[name].d1_databases).toEqual([expect.objectContaining({ binding: 'DB', database_name: `coffee-db-${name}` })]);
    expect(config.env[name].vars.ENV).toBe(name);
  });

  it.each(['dev', 'prod'] as const)('%s uses its own Firebase project and admin app', (name) => {
    const [project, appPrefix] = projects[name];
    expect(config.env[name].vars.FIREBASE_PROJECT_ID).toBe(project);
    expect(config.env[name].vars.FIREBASE_APP_ID?.startsWith(appPrefix)).toBe(true);
  });

  it.each(['dev', 'prod'] as const)('%s rate limits TOTP attempts to 5 a minute', (name) => {
    expect(config.env[name].ratelimits).toEqual([expect.objectContaining({ name: 'TOTP_LIMIT', simple: { limit: 5, period: 60 } })]);
  });

  it('never puts ADMIN_UIDS or the TOTP secret in the repo (Worker secrets only)', () => {
    for (const section of [config, config.env.dev, config.env.prod]) {
      expect(Object.keys(section.vars)).not.toContain('ADMIN_UIDS');
      expect(Object.keys(section.vars)).not.toContain('ADMIN_TOTP_SECRET');
    }
  });
});
