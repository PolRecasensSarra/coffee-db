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
import { QueryBudgetError, TransientDbError, createDb } from '@coffee-db/db';
import { Hono, type Context, type Handler, type MiddlewareHandler } from 'hono';
import { every } from 'hono/combine';
import { AdminError, type AdminAppEnv, type AdminCtx } from './http.ts';
import { ROUTES, routeKey, type AdminLevel, type AdminRoute, type AdminRouteKey } from './routes.ts';
import {
  addNotDuplicate,
  approveBatch,
  batchEdit,
  changeOne,
  createCoffee,
  deleteBatch,
  editCoffee,
  eraseCoffee,
  getBarcode,
  getCoffee,
  getPhoto,
  getQueue,
  importCoffee,
  listCoffees,
  listNotDuplicates,
  mergeCoffee,
  putPhoto,
  deletePhoto,
  restoreBatch,
  removeNotDuplicate,
} from './routes/coffees.ts';
import { getPublishedFile } from './routes/export.ts';
import { checkImport } from './routes/import.ts';
import {
  deleteRoaster,
  editRoaster,
  getHealth,
  getRoaster,
  getStats,
  getAddedPerWeek,
  getSent,
  getUser,
  listAudit,
  listReports,
  listRoasters, listUsers,
  mergeRoaster,
  requestPublish,
  resolveReport,
  setBanned,
  setLockdown,
} from './routes/others.ts';
import { applySuggestion, getSuggestion, rejectSuggestion } from './routes/suggestions.ts';

export interface AdminEnv {
  ENV: string;
  /** The deployed program version: the tag (prod) or the commit (dev); set by the deploy workflows. */
  APP_VERSION?: string | undefined;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** The published files of coffee-db-content (entrypoint `PublishedFiles`). */
  CONTENT?: { fetch(request: Request): Promise<Response> } | undefined;
  /** Public Firebase web config of the "Coffee DB admin" app. */
  FIREBASE_PROJECT_ID: string;
  FIREBASE_API_KEY: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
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
  /** Seconds since the epoch (tokens). */
  now(): number;
  /** Milliseconds since the epoch (D1 rows). */
  nowMs(): number;
  /** One line per request, without personal data. */
  log(line: Record<string, unknown>): void;
}

export function defaultDeps(): AdminDeps {
  return {
    idTokenKeys: createJwksSource(FIREBASE_ID_TOKEN_JWKS_URL),
    now: () => Math.floor(Date.now() / 1000),
    nowMs: () => Date.now(),
    log: (line) => console.log(JSON.stringify(line)),
  };
}

export { ROUTES, type AdminLevel };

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
    // blob: shows the unpublished photos, fetched with the token.
    "img-src 'self' blob:",
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
    `frame-src https://${projectId}.firebaseapp.com`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

type AppEnv = AdminAppEnv;
type Status = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 428 | 429 | 500 | 503;

function sessionCookie(value: string, maxAge: number): string {
  return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

function fail(c: Context<AppEnv>, status: Status, error: string, extra: Record<string, unknown> = {}) {
  return c.json({ error, ...extra }, status);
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

type RouteHandler = (c: AdminCtx, deps: AdminDeps) => Response | Promise<Response>;

/** Earn the second factor: a 6-digit code from the authenticator app. */
async function startSession(c: AdminCtx, deps: AdminDeps) {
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
}

/** One handler per declared route; a missing one does not compile. */
const HANDLERS: Record<AdminRouteKey, RouteHandler> = {
  'POST /v1/admin/session': startSession,
  'DELETE /v1/admin/session': (c) => {
    c.header('Set-Cookie', sessionCookie('', 0));
    return c.json({ ok: true });
  },
  'GET /v1/admin/whoami': (c, deps) => {
    const token = c.get('token');
    return c.json({ uid: token.uid, admin: true, recentLogin: isRecentLogin(token.authTime, deps.now()) });
  },
  'GET /v1/admin/queue': getQueue,
  'GET /v1/admin/coffees': (c) => listCoffees(c),
  'POST /v1/admin/coffees': createCoffee,
  'POST /v1/admin/coffees/approve-batch': approveBatch,
  'POST /v1/admin/coffees/batch-edit': batchEdit,
  'POST /v1/admin/coffees/delete-batch': deleteBatch,
  'POST /v1/admin/coffees/restore-batch': restoreBatch,
  'GET /v1/admin/coffees/:id': (c) => getCoffee(c),
  'GET /v1/admin/not-duplicates': (c) => listNotDuplicates(c),
  'POST /v1/admin/not-duplicates': addNotDuplicate,
  'DELETE /v1/admin/not-duplicates': removeNotDuplicate,
  'GET /v1/admin/barcodes/:code': (c) => getBarcode(c),
  'PUT /v1/admin/coffees/:id': editCoffee,
  'POST /v1/admin/coffees/:id/approve': changeOne('approve'),
  'POST /v1/admin/coffees/:id/reject': changeOne('reject'),
  'POST /v1/admin/coffees/:id/delete': changeOne('delete'),
  'POST /v1/admin/coffees/:id/restore': changeOne('restore'),
  'POST /v1/admin/coffees/:id/erase': eraseCoffee,
  'POST /v1/admin/coffees/:id/merge': mergeCoffee,
  'GET /v1/admin/coffees/:id/photos/:side': (c) => getPhoto(c),
  'PUT /v1/admin/coffees/:id/photos/:side': putPhoto,
  'DELETE /v1/admin/coffees/:id/photos/:side': deletePhoto,
  'POST /v1/admin/import/check': (c) => checkImport(c),
  'POST /v1/admin/import': importCoffee,
  'GET /v1/admin/export/file': (c) => getPublishedFile(c),
  'GET /v1/admin/suggestions/:id': (c) => getSuggestion(c),
  'POST /v1/admin/suggestions/:id/apply': applySuggestion,
  'POST /v1/admin/suggestions/:id/reject': rejectSuggestion,
  'GET /v1/admin/roasters': (c) => listRoasters(c),
  'GET /v1/admin/roasters/:id': (c) => getRoaster(c),
  'PUT /v1/admin/roasters/:id': editRoaster,
  'POST /v1/admin/roasters/:id/merge': mergeRoaster,
  'POST /v1/admin/roasters/:id/delete': deleteRoaster,
  'GET /v1/admin/users': (c) => listUsers(c),
  'GET /v1/admin/users/:uid': (c) => getUser(c),
  'GET /v1/admin/users/:uid/sent': (c) => getSent(c),
  'POST /v1/admin/users/:uid/ban': setBanned(true),
  'POST /v1/admin/users/:uid/unban': setBanned(false),
  'GET /v1/admin/reports': (c) => listReports(c),
  'POST /v1/admin/reports/:id/resolve': resolveReport,
  'GET /v1/admin/stats': getStats,
  'GET /v1/admin/stats/added': getAddedPerWeek,
  'GET /v1/admin/health': getHealth,
  'GET /v1/admin/audit': (c) => listAudit(c),
  'POST /v1/admin/lockdown': setLockdown,
  'POST /v1/admin/publish': requestPublish,
};

/** Runs before the guards: the route and a D1 handle with its query maximum. */
function prepare(deps: AdminDeps, route: AdminRoute): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('route', route);
    c.set('startedAt', deps.nowMs());
    c.set('db', createDb(c.env.DB, { maxQueries: route.maxQueries }));
    await next();
  };
}

/** After the guards: a body where none is expected is refused, not ignored. */
function noBody(route: AdminRoute): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (route.maxBody === 0 && c.req.method !== 'GET' && Number(c.req.header('Content-Length') ?? '0') > 0) {
      return fail(c, 413, 'too_large');
    }
    await next();
  };
}

/** `extend` lets tests mount extra routes (e.g. a fake destructive one) with the real guards. */
export function createApp(deps: AdminDeps, extend?: (app: Hono<AppEnv>) => void) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(API_HEADERS)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    }
    const route = c.get('route');
    if (route !== undefined) {
      const usage = c.get('db').usage();
      deps.log({
        route: routeKey(route),
        status: c.res.status,
        ms: deps.nowMs() - c.get('startedAt'),
        queries: usage.queries,
        rowsRead: usage.rowsRead,
        rowsWritten: usage.rowsWritten,
      });
    }
  });

  for (const route of ROUTES) {
    const handler: Handler<AppEnv> = (c) => HANDLERS[routeKey(route) as AdminRouteKey](c, deps);
    app.on(route.method, route.path, prepare(deps, route), guard(deps, route.level), noBody(route), handler);
  }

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
      googleClientId: c.env.GOOGLE_OAUTH_CLIENT_ID ?? '',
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

  app.onError((error, c) => {
    if (error instanceof AdminError) return fail(c, error.status, error.code, error.extra);
    if (error instanceof TransientDbError) return fail(c, 503, 'try_again');
    if (error instanceof QueryBudgetError) console.error('query budget exceeded');
    return fail(c, 500, 'internal');
  });
  return app;
}

export function createWorker(deps: AdminDeps): ExportedHandler<AdminEnv> {
  const app = createApp(deps);
  return { fetch: (request, env, ctx) => app.fetch(request, env, ctx) };
}
