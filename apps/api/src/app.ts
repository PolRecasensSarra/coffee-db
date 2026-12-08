import {
  AuthError,
  GITHUB_OIDC_JWKS_URL,
  bearerToken,
  createJwksSource,
  parseList,
  verifyGithubOidc,
  type KeySource,
} from '@coffee-db/auth';
import { createDb, readMeta } from '@coffee-db/db';
import { Hono } from 'hono';
import { runCron, type CronDeps } from './cron.ts';

export interface Env {
  ENV: string;
  DB: D1Database;
  LIBRARY: D1Database;
  /** `owner/name` allowed to call `/v1/internal/*`. */
  GITHUB_REPOSITORY: string;
  /** Workflow files allowed to call `/v1/internal/*`, comma-separated. */
  GITHUB_OIDC_WORKFLOWS: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  /** Secret (wrangler secret put). */
  GITHUB_APP_PRIVATE_KEY?: string;
  /** Optional: a workflow the cron starts on every run (block 2 smoke test). */
  CRON_DISPATCH_WORKFLOW?: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_PROJECT_NUMBER: string;
  APP_CHECK_APPS: string;
  /**
   * Secret (block 3): comma-separated admin uids, the same as in
   * coffee-db-admin. Only for `GET /v1/me` → `isAdmin` (block 5); admin
   * routes never exist in this Worker.
   */
  ADMIN_UIDS?: string | undefined;
}

export interface ApiDeps extends CronDeps {
  githubKeys: KeySource;
}

export function defaultDeps(): ApiDeps {
  return { githubKeys: createJwksSource(GITHUB_OIDC_JWKS_URL) };
}

type Level = 'internal';

/**
 * Deny by default (Principle 3.3): only the routes listed here exist, each
 * with its access level checked before anything else runs. Block 5 adds the
 * rest.
 */
export const ROUTES: ReadonlyArray<{ method: 'GET'; path: string; level: Level }> = [
  { method: 'GET', path: '/v1/internal/ping', level: 'internal' },
];

export function createApp(deps: ApiDeps) {
  const app = new Hono<{ Bindings: Env }>();

  app.use('/v1/internal/*', async (c, next) => {
    const token = bearerToken(c.req.raw);
    if (token === null) return c.json({ error: 'unauthorized' }, 401);
    try {
      await verifyGithubOidc(token, {
        keys: deps.githubKeys,
        audience: `coffee-db-api-${c.env.ENV}`,
        repository: c.env.GITHUB_REPOSITORY,
        workflows: parseList(c.env.GITHUB_OIDC_WORKFLOWS),
      });
    } catch (error) {
      if (error instanceof AuthError) return c.json({ error: 'unauthorized' }, 401);
      throw error;
    }
    await next();
  });

  // Proves the whole circuit: OIDC token, Worker, both D1 bindings and the
  // 0001 migrations. Two primary-key reads, 2 rows.
  app.get('/v1/internal/ping', async (c) => {
    const [catalog, library] = await Promise.all([
      readMeta(createDb(c.env.DB), 'database'),
      readMeta(createDb(c.env.LIBRARY), 'database'),
    ]);
    return c.json({ ok: true, env: c.env.ENV, catalog: catalog?.value ?? null, library: library?.value ?? null });
  });

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  app.onError((_error, c) => c.json({ error: 'internal' }, 500));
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
