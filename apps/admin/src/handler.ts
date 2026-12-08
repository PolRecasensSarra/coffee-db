/**
 * coffee-db-admin (plan Part 0-A, block 3): the admin panel and the only
 * place where `/v1/admin/*` exists, on its own origin with a strict CSP.
 *
 * Who gets in (block 3, `requireAdmin`), with no D1 query:
 *   1. a Firebase ID token for this environment's project, verified;
 *   2. its uid listed in the `ADMIN_UIDS` secret;
 *   3. `email_verified`;
 *   4. the second factor: a signed 12 h cookie earned with a 6-digit TOTP
 *      code (replaces Cloudflare Access, whose free plan asks for a card);
 *   5. destructive actions also need a sign-in younger than 12 h (`auth_time`).
 */
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_MAX_AGE,
  AuthError,
  FIREBASE_ID_TOKEN_JWKS_URL,
  adminDenial,
  bearerToken,
  createAdminSession,
  createJwksSource,
  isRecentLogin,
  readCookie,
  verifyAdminSession,
  verifyIdToken,
  verifyTotp,
  type IdToken,
  type KeySource,
} from '@coffee-db/auth';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';

export interface AdminEnv {
  ENV: string;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Public Firebase web config of the "Coffee DB admin" app. */
  FIREBASE_PROJECT_ID: string;
  FIREBASE_API_KEY: string;
  FIREBASE_APP_ID: string;
  /** Secret: comma-separated admin uids. Missing = nobody is admin. */
  ADMIN_UIDS?: string | undefined;
  /** Secret: base32 TOTP key. Missing = the second factor denies everyone. */
  ADMIN_TOTP_SECRET?: string | undefined;
  /** Rate limit for TOTP attempts (5 a minute per uid). */
  TOTP_LIMIT: RateLimit;
}

export interface AdminDeps {
  idTokenKeys: KeySource;
  /** Seconds since the epoch. */
  now(): number;
}

export function defaultDeps(): AdminDeps {
  return {
    idTokenKeys: createJwksSource(FIREBASE_ID_TOKEN_JWKS_URL),
    now: () => Math.floor(Date.now() / 1000),
  };
}

/**
 * Access levels of the admin API (Principle 3.3: every route declares one).
 * - `adminToken`: steps 1–3 only; used to earn the second factor.
 * - `admin`: steps 1–4 (`requireAdmin`).
 * - `adminRecent`: steps 1–5, for destructive actions (block 5 adds them).
 */
export type AdminLevel = 'adminToken' | 'admin' | 'adminRecent';

export const ROUTES: ReadonlyArray<{ method: 'GET' | 'POST' | 'DELETE'; path: string; level: AdminLevel }> = [
  { method: 'POST', path: '/v1/admin/session', level: 'adminToken' },
  { method: 'DELETE', path: '/v1/admin/session', level: 'adminToken' },
  { method: 'GET', path: '/v1/admin/whoami', level: 'admin' },
];

const API_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
};

/**
 * The panel signs in with Firebase Auth (Google popup): its script and
 * iframe come from Google, nothing else from outside.
 */
export function panelCsp(projectId: string): string {
  return [
    "default-src 'none'",
    "script-src 'self' https://apis.google.com",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
    `frame-src https://${projectId}.firebaseapp.com`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

type AppEnv = { Bindings: AdminEnv; Variables: { token: IdToken } };
type Status = 400 | 401 | 403 | 404 | 405 | 429 | 500 | 503;

function sessionCookie(value: string, maxAge: number): string {
  return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

function fail(c: Context<AppEnv>, status: Status, error: string) {
  return c.json({ error }, status);
}

/** Steps 1–3 (see the top of the file). */
function requireAdminToken(deps: AdminDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const raw = bearerToken(c.req.raw);
    if (raw === null) return fail(c, 401, 'unauthorized');
    let token: IdToken;
    try {
      token = await verifyIdToken(raw, { keys: deps.idTokenKeys, projectId: c.env.FIREBASE_PROJECT_ID, now: deps.now() });
    } catch (error) {
      if (error instanceof AuthError) return fail(c, 401, 'unauthorized');
      throw error;
    }
    // Same answer for both reasons: nothing to learn by probing.
    if (adminDenial(token, c.env.ADMIN_UIDS) !== null) return fail(c, 403, 'forbidden');
    c.set('token', token);
    await next();
  };
}

/** Step 4: the 12 h second-factor cookie. */
function requireSecondFactor(deps: AdminDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let ok: boolean;
    try {
      ok = await verifyAdminSession(
        c.env.ADMIN_TOTP_SECRET,
        readCookie(c.req.raw, ADMIN_SESSION_COOKIE),
        c.get('token').uid,
        c.env.ENV,
        deps.now(),
      );
    } catch (error) {
      if (error instanceof AuthError) return fail(c, 503, 'not_configured');
      throw error;
    }
    if (!ok) return fail(c, 401, 'second_factor_required');
    await next();
  };
}

/** Step 5: destructive actions need a sign-in younger than 12 h. */
function requireRecentLogin(deps: AdminDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!isRecentLogin(c.get('token').authTime, deps.now())) return fail(c, 401, 'recent_login_required');
    await next();
  };
}

/** The middleware chain for each level, run in order; the first refusal answers. */
export function guard(deps: AdminDeps, level: AdminLevel): MiddlewareHandler<AppEnv> {
  const chain = [requireAdminToken(deps)];
  if (level !== 'adminToken') chain.push(requireSecondFactor(deps));
  if (level === 'adminRecent') chain.push(requireRecentLogin(deps));
  return every(...chain);
}

function levelOf(method: string, path: string): AdminLevel {
  const route = ROUTES.find((r) => r.method === method && r.path === path);
  if (route === undefined) throw new Error(`Route ${method} ${path} declares no level`);
  return route.level;
}

/** `extend` lets tests mount extra routes (e.g. a fake destructive one) with the real guards. */
export function createApp(deps: AdminDeps, extend?: (app: Hono<AppEnv>) => void) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(API_HEADERS)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    }
  });

  // Earn the second factor: a 6-digit code from the authenticator app.
  app.post('/v1/admin/session', guard(deps, levelOf('POST', '/v1/admin/session')), async (c) => {
    const token = c.get('token');
    const { success } = await c.env.TOTP_LIMIT.limit({ key: `totp:${token.uid}` });
    if (!success) return fail(c, 429, 'too_many_attempts');
    const text = await c.req.text();
    if (text.length > 200) return fail(c, 400, 'bad_request');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return fail(c, 400, 'bad_request');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).join() !== 'code') {
      return fail(c, 400, 'bad_request');
    }
    const code = (body as { code: unknown }).code;
    if (typeof code !== 'string') return fail(c, 400, 'bad_request');
    const now = deps.now();
    let session: string;
    try {
      if (!(await verifyTotp(c.env.ADMIN_TOTP_SECRET, code, now))) return fail(c, 401, 'wrong_code');
      session = await createAdminSession(c.env.ADMIN_TOTP_SECRET, token.uid, c.env.ENV, now);
    } catch (error) {
      if (error instanceof AuthError) return fail(c, 503, 'not_configured');
      throw error;
    }
    c.header('Set-Cookie', sessionCookie(session, ADMIN_SESSION_MAX_AGE));
    return c.json({ ok: true, expiresIn: ADMIN_SESSION_MAX_AGE });
  });

  app.delete('/v1/admin/session', guard(deps, levelOf('DELETE', '/v1/admin/session')), (c) => {
    c.header('Set-Cookie', sessionCookie('', 0));
    return c.json({ ok: true });
  });

  app.get('/v1/admin/whoami', guard(deps, levelOf('GET', '/v1/admin/whoami')), (c) => {
    const token = c.get('token');
    return c.json({ uid: token.uid, admin: true, recentLogin: isRecentLogin(token.authTime, deps.now()) });
  });

  extend?.(app);

  // Deny by default: any other API path does not exist.
  app.all('/v1/*', (c) => fail(c, 404, 'not_found'));

  // Public Firebase web config for the panel (not secret, by design).
  app.get('/config.json', (c) =>
    c.json({
      apiKey: c.env.FIREBASE_API_KEY,
      authDomain: `${c.env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
      projectId: c.env.FIREBASE_PROJECT_ID,
      appId: c.env.FIREBASE_APP_ID,
    }),
  );

  // The panel files, with the panel's CSP.
  app.all('*', async (c) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return fail(c, 405, 'method_not_allowed');
    const asset = await c.env.ASSETS.fetch(c.req.raw);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(API_HEADERS)) response.headers.set(name, value);
    response.headers.set('Content-Security-Policy', panelCsp(c.env.FIREBASE_PROJECT_ID));
    return response;
  });

  app.onError((_error, c) => fail(c, 500, 'internal'));
  return app;
}

export function createWorker(deps: AdminDeps): ExportedHandler<AdminEnv> {
  const app = createApp(deps);
  return { fetch: (request, env, ctx) => app.fetch(request, env, ctx) };
}
