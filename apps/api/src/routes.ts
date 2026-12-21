/**
 * Deny by default (Principle 3.3): only the routes listed here exist. Each
 * one declares its access level, whether it is a user write (lockdown
 * applies), its maximum number of D1 queries (block 5.3; enforced at run time
 * by packages/db, so going over is a 500 in tests, never a silent overspend)
 * and its maximum body size. A test fails if a registered route is missing
 * here, or if a route here has no handler or no positive and negative tests.
 */

/**
 * - `public`: nothing to check (the signed unsubscribe link proves itself).
 * - `user`: App Check + ID token.
 * - `verifiedUser`: as `user`, and `email_verified` (writes to the catalog).
 * - `internal`: GitHub Actions OIDC token, nothing else.
 */
export type Level = 'public' | 'user' | 'verifiedUser' | 'internal';

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface RouteDef {
  method: Method;
  /** Hono path pattern. */
  path: string;
  level: Level;
  /** A user write: refused with 503 while lockdown is on. */
  write: boolean;
  /** D1 statements per request, the lockdown read included. */
  maxQueries: number;
  /** Bytes; 0 = no body accepted. */
  maxBody: number;
  /**
   * `internal` only: the workflows that may call it (block 5.7), among the
   * ones GITHUB_OIDC_WORKFLOWS allows in this environment. Missing = any of those.
   */
  workflows?: readonly string[];
}

export const ROUTES = [
  { method: 'GET', path: '/v1/me', level: 'user', write: false, maxQueries: 2, maxBody: 0 },
  { method: 'PATCH', path: '/v1/me', level: 'user', write: true, maxQueries: 2, maxBody: 1024 },
  // Per database: catalog 1 + lockdown read, photos up to 8 chunks, library up to 8 chunks (18 in all, under D1's 50 per request).
  { method: 'DELETE', path: '/v1/me', level: 'user', write: true, maxQueries: 10, maxBody: 0 },
  { method: 'GET', path: '/v1/me/coffees', level: 'user', write: false, maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/barcodes/:ean', level: 'user', write: false, maxQueries: 1, maxBody: 0 },
  // JSON (≤ 30 KB) + 2 WebP photos of ≤ 120 KB + multipart framing.
  { method: 'POST', path: '/v1/coffees', level: 'verifiedUser', write: true, maxQueries: 25, maxBody: 300_000 },
  { method: 'POST', path: '/v1/reports', level: 'verifiedUser', write: true, maxQueries: 5, maxBody: 2048 },
  // A change to a coffee of the catalog, or to one's own still unreviewed.
  { method: 'POST', path: '/v1/coffees/:id/suggestions', level: 'verifiedUser', write: true, maxQueries: 22, maxBody: 32_000 },
  // Lockdown is checked inside, only when there is something to write.
  // 500 items of up to 32 KB do not fit: the app also splits by size.
  { method: 'POST', path: '/v1/library/sync', level: 'user', write: false, maxQueries: 4, maxBody: 1_000_000 },
  // Own photos (card BumxdFXf): one WebP of ≤ 120 KB per library coffee.
  { method: 'PUT', path: '/v1/library/photos/:coffeeId', level: 'user', write: true, maxQueries: 3, maxBody: 122_880 },
  { method: 'GET', path: '/v1/library/photos/:coffeeId', level: 'user', write: false, maxQueries: 1, maxBody: 0 },
  { method: 'DELETE', path: '/v1/library/photos/:coffeeId', level: 'user', write: true, maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/unsubscribe', level: 'public', write: false, maxQueries: 0, maxBody: 0 },
  { method: 'POST', path: '/v1/unsubscribe', level: 'public', write: false, maxQueries: 1, maxBody: 1024 },
  { method: 'GET', path: '/v1/internal/ping', level: 'internal', write: false, maxQueries: 2, maxBody: 0 },
  // Block 5.7: one workflow each (they arrive in block 7).
  { method: 'GET', path: '/v1/internal/changes', level: 'internal', write: false, maxQueries: 4, maxBody: 0, workflows: ['publish.yml'] },
  { method: 'GET', path: '/v1/internal/popular', level: 'internal', write: false, maxQueries: 1, maxBody: 0, workflows: ['publish.yml'] },
  { method: 'GET', path: '/v1/internal/photos', level: 'internal', write: false, maxQueries: 1, maxBody: 0, workflows: ['publish.yml'] },
  { method: 'POST', path: '/v1/internal/publish/complete', level: 'internal', write: false, maxQueries: 8, maxBody: 200_000, workflows: ['publish.yml'] },
  { method: 'GET', path: '/v1/internal/state', level: 'internal', write: false, maxQueries: 1, maxBody: 0, workflows: ['publish.yml', 'daily.yml'] },
  { method: 'POST', path: '/v1/internal/jobs/report', level: 'internal', write: false, maxQueries: 4, maxBody: 4_000, workflows: ['publish.yml', 'daily.yml'] },
  { method: 'GET', path: '/v1/internal/events', level: 'internal', write: false, maxQueries: 1, maxBody: 0, workflows: ['publish.yml'] },
  { method: 'POST', path: '/v1/internal/events/ack', level: 'internal', write: false, maxQueries: 1, maxBody: 40_000, workflows: ['publish.yml'] },
  { method: 'GET', path: '/v1/internal/export', level: 'internal', write: false, maxQueries: 1, maxBody: 0, workflows: ['daily.yml'] },
  { method: 'POST', path: '/v1/internal/accounts/reconcile', level: 'internal', write: false, maxQueries: 10, maxBody: 8_000, workflows: ['daily.yml'] },
  { method: 'POST', path: '/v1/internal/lockdown', level: 'internal', write: false, maxQueries: 2, maxBody: 200, workflows: ['lockdown.yml'] },
] as const satisfies readonly RouteDef[];

type Declared = (typeof ROUTES)[number];
/** `"GET /v1/me"`… one key per declared route (distributes over the union). */
export type RouteKey = Declared extends infer R ? (R extends { method: infer M extends string; path: infer P extends string } ? `${M} ${P}` : never) : never;

export function routeKey(route: Pick<RouteDef, 'method' | 'path'>): string {
  return `${route.method} ${route.path}`;
}
