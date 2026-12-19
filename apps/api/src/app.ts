import {
  APP_CHECK_JWKS_URL,
  FIREBASE_ID_TOKEN_JWKS_URL,
  GITHUB_OIDC_JWKS_URL,
  createJwksSource,
  type KeySource,
} from '@coffee-db/auth';
import { QueryBudgetError, TransientDbError } from '@coffee-db/db';
import { Hono, type Handler } from 'hono';
import { runCron, type CronDeps } from './cron.ts';
import { ApiError, errorBody } from './errors.ts';
import { newLockdownCache, type LockdownCache } from './lockdown.ts';
import { pipeline, type AppEnv, type Ctx } from './pipeline.ts';
import { ROUTES, routeKey, type RouteKey } from './routes.ts';
import { deleteMe } from './routes/account.ts';
import { getBarcode } from './routes/barcodes.ts';
import { postCoffee } from './routes/coffees.ts';
import { ackEvents, changes, events, exportTable, jobReport, lockdown, photos, ping, popular, publishComplete, reconcileAccounts, state } from './routes/internal.ts';
import { syncLibrary } from './routes/library.ts';
import { deletePhoto, getPhoto, putPhoto } from './routes/photos.ts';
import { getMe, listMyCoffees, patchMe } from './routes/me.ts';
import { postSuggestion } from './routes/suggestions.ts';
import { postReport } from './routes/reports.ts';
import { doUnsubscribe, showUnsubscribe } from './routes/unsubscribe.ts';

export interface Env {
  ENV: string;
  DB: D1Database;
  LIBRARY: D1Database;
  /** Users' own coffee photos (card BumxdFXf). */
  PHOTOS: D1Database;
  /** `owner/name` allowed to call `/v1/internal/*`. */
  GITHUB_REPOSITORY: string;
  /** Workflow files allowed to call `/v1/internal/*`, comma-separated. */
  GITHUB_OIDC_WORKFLOWS: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  /** Secret (wrangler secret put). */
  GITHUB_APP_PRIVATE_KEY?: string;
  /** What the cron may start, comma-separated: `publish`, `daily` (block 7). */
  CRON_JOBS?: string;
  /** `"true"` = notices not sent yet count as publication work (block 8). */
  NOTIFY_EVENTS?: string;
  /** Minimum minutes between two publications the cron starts (default 15). */
  PUBLISH_MIN_INTERVAL_MIN?: string;
  /** Account id (not a secret) and token (secret) to read the quota use. */
  CF_ACCOUNT_ID?: string;
  CF_ANALYTICS_TOKEN?: string | undefined;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_PROJECT_NUMBER: string;
  APP_CHECK_APPS: string;
  /**
   * Secret (block 3): comma-separated admin uids, the same as in
   * coffee-db-admin. Only for `GET /v1/me` → `isAdmin`; admin routes never
   * exist in this Worker.
   */
  ADMIN_UIDS?: string | undefined;
  /** Secret (block 8): HMAC key of the one-click unsubscribe links, ≥ 32 characters. */
  UNSUBSCRIBE_SECRET?: string | undefined;
  /**
   * The web API key of the Firebase project (public, it ships in the app):
   * deleting the Auth account with the user's own ID token (block 5.5).
   */
  FIREBASE_API_KEY?: string | undefined;
  /** Local only: the Auth emulator, e.g. `127.0.0.1:9099`. */
  FIREBASE_AUTH_EMULATOR_HOST?: string | undefined;
  /** Bursts per uid (or per IP on public routes), block 5.8. */
  USER_LIMIT: RateLimit;
}

export interface ApiDeps extends CronDeps {
  githubKeys: KeySource;
  appCheckKeys: KeySource;
  idTokenKeys: KeySource;
  /** Milliseconds since the epoch. */
  now(): number;
  /** One line per request, without personal data (block 5.2, step 7). */
  log(line: Record<string, unknown>): void;
  lockdown: LockdownCache;
  /** Outgoing calls (Identity Toolkit). */
  fetch: typeof fetch;
}

export function defaultDeps(): ApiDeps {
  return {
    githubKeys: createJwksSource(GITHUB_OIDC_JWKS_URL),
    appCheckKeys: createJwksSource(APP_CHECK_JWKS_URL),
    idTokenKeys: createJwksSource(FIREBASE_ID_TOKEN_JWKS_URL),
    now: () => Date.now(),
    log: (line) => console.log(JSON.stringify(line)),
    lockdown: newLockdownCache(),
    fetch: (input, init) => fetch(input, init),
  };
}

export { ROUTES };

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};

type RouteHandler = (c: Ctx, deps: ApiDeps) => Response | Promise<Response>;

/** One handler per declared route; the type makes a missing one a compile error. */
const HANDLERS: Record<RouteKey, RouteHandler> = {
  'GET /v1/me': (c, deps) => getMe(c, deps.now()),
  'PATCH /v1/me': (c, deps) => patchMe(c, deps.now()),
  'DELETE /v1/me': (c, deps) => deleteMe(c, deps),
  'GET /v1/me/coffees': (c) => listMyCoffees(c),
  'GET /v1/barcodes/:ean': (c) => getBarcode(c),
  'POST /v1/coffees': (c, deps) => postCoffee(c, deps.now()),
  'POST /v1/reports': (c, deps) => postReport(c, deps.now()),
  'POST /v1/coffees/:id/suggestions': (c, deps) => postSuggestion(c, deps.now()),
  'POST /v1/library/sync': (c, deps) => syncLibrary(c, deps),
  'PUT /v1/library/photos/:coffeeId': (c, deps) => putPhoto(c, deps),
  'GET /v1/library/photos/:coffeeId': (c) => getPhoto(c),
  'DELETE /v1/library/photos/:coffeeId': (c) => deletePhoto(c),
  'GET /v1/unsubscribe': (c, deps) => showUnsubscribe(c, deps),
  'POST /v1/unsubscribe': (c, deps) => doUnsubscribe(c, deps),
  'GET /v1/internal/ping': (c) => ping(c),
  'GET /v1/internal/changes': (c) => changes(c),
  'GET /v1/internal/photos': (c) => photos(c),
  'GET /v1/internal/popular': (c) => popular(c),
  'POST /v1/internal/publish/complete': (c, deps) => publishComplete(c, deps),
  'GET /v1/internal/state': (c) => state(c),
  'POST /v1/internal/jobs/report': (c, deps) => jobReport(c, deps),
  'GET /v1/internal/events': (c) => events(c),
  'POST /v1/internal/events/ack': (c, deps) => ackEvents(c, deps),
  'GET /v1/internal/export': (c) => exportTable(c),
  'POST /v1/internal/accounts/reconcile': (c) => reconcileAccounts(c),
  'POST /v1/internal/lockdown': (c, deps) => lockdown(c, deps),
};

function toResponse(error: unknown, c: Ctx): Response {
  if (error instanceof ApiError) return c.json(errorBody(error.code, error.message, error.extra), error.status);
  if (error instanceof TransientDbError) return c.json(errorBody('internal', 'Try again in a moment.'), 503);
  if (error instanceof QueryBudgetError) console.error('query budget exceeded');
  return c.json(errorBody('internal', 'Something went wrong.'), 500);
}

export function createApp(deps: ApiDeps) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!c.res.headers.has(name)) c.res.headers.set(name, value);
    }
    const route = c.get('route');
    if (route !== undefined) {
      const usage = c.get('db').usage();
      const library = c.get('library').usage();
      const photos = c.get('photos').usage();
      deps.log({
        route: routeKey(route),
        status: c.res.status,
        ms: deps.now() - c.get('startedAt'),
        queries: usage.queries + library.queries + photos.queries,
        rowsRead: usage.rowsRead + library.rowsRead + photos.rowsRead,
        rowsWritten: usage.rowsWritten + library.rowsWritten + photos.rowsWritten,
      });
    }
  });

  for (const route of ROUTES) {
    const handler: Handler<AppEnv> = (c) => HANDLERS[routeKey(route) as RouteKey](c, deps);
    app.on(route.method, route.path, pipeline(deps, route), handler);
  }

  // Deny by default: anything not declared does not exist.
  app.notFound((c) => c.json(errorBody('notFound', 'Not found.'), 404));
  app.onError((error, c) => toResponse(error, c));
  return app;
}

export function createWorker(deps: ApiDeps): ExportedHandler<Env> {
  const app = createApp(deps);
  return {
    fetch: (request, env, ctx) => app.fetch(request, env, ctx),
    scheduled: (_controller, env, ctx) => {
      ctx.waitUntil(runCron(env, deps));
    },
  };
}
