/**
 * Every admin route (block 5.6), deny by default: anything else is a 404.
 * Each one declares its level (block 3.5), its maximum of D1 queries
 * (enforced by packages/db) and of body bytes. A test fails if a route has
 * no handler or no tests for each kind of caller.
 *
 * - `adminToken`: Firebase ID token of an admin uid, email verified.
 * - `admin`: and the 12 h second factor (`requireAdmin`).
 * - `adminRecent`: and a sign-in younger than 12 h: destructive actions
 *   (delete, merge, ban).
 */
export type AdminLevel = 'adminToken' | 'admin' | 'adminRecent';

export interface AdminRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  level: AdminLevel;
  maxQueries: number;
  /** Bytes; 0 = no body. */
  maxBody: number;
}

const COFFEE_JSON = 40_000;

export const ROUTES = [
  { method: 'POST', path: '/v1/admin/session', level: 'adminToken', maxQueries: 0, maxBody: 200 },
  { method: 'DELETE', path: '/v1/admin/session', level: 'adminToken', maxQueries: 0, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/whoami', level: 'admin', maxQueries: 0, maxBody: 0 },
  // Coffees
  { method: 'GET', path: '/v1/admin/queue', level: 'admin', maxQueries: 6, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/coffees', level: 'admin', maxQueries: 5, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/coffees', level: 'admin', maxQueries: 16, maxBody: COFFEE_JSON },
  { method: 'POST', path: '/v1/admin/coffees/approve-batch', level: 'admin', maxQueries: 10, maxBody: 4096 },
  // Block A5: one change, or deleting, for several coffees of Catalog.
  { method: 'POST', path: '/v1/admin/coffees/batch-edit', level: 'admin', maxQueries: 10, maxBody: 4096 },
  { method: 'POST', path: '/v1/admin/coffees/delete-batch', level: 'adminRecent', maxQueries: 10, maxBody: 4096 },
  { method: 'POST', path: '/v1/admin/coffees/restore-batch', level: 'admin', maxQueries: 13, maxBody: 4096 },
  { method: 'GET', path: '/v1/admin/coffees/:id', level: 'admin', maxQueries: 8, maxBody: 0 },
  // Duplicates: pairs that are not the same coffee.
  { method: 'GET', path: '/v1/admin/not-duplicates', level: 'admin', maxQueries: 4, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/not-duplicates', level: 'admin', maxQueries: 3, maxBody: 200 },
  { method: 'DELETE', path: '/v1/admin/not-duplicates', level: 'admin', maxQueries: 2, maxBody: 200 },
  // Block 22: open a coffee by the code on its bag.
  { method: 'GET', path: '/v1/admin/barcodes/:code', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'PUT', path: '/v1/admin/coffees/:id', level: 'admin', maxQueries: 22, maxBody: COFFEE_JSON },
  { method: 'POST', path: '/v1/admin/coffees/:id/approve', level: 'admin', maxQueries: 10, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/coffees/:id/reject', level: 'admin', maxQueries: 10, maxBody: 900 },
  { method: 'POST', path: '/v1/admin/coffees/:id/delete', level: 'adminRecent', maxQueries: 10, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/coffees/:id/restore', level: 'admin', maxQueries: 13, maxBody: 0 },
  // For good, only from deleted.
  { method: 'POST', path: '/v1/admin/coffees/:id/erase', level: 'adminRecent', maxQueries: 12, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/coffees/:id/merge', level: 'adminRecent', maxQueries: 35, maxBody: COFFEE_JSON },
  { method: 'GET', path: '/v1/admin/coffees/:id/photos/:side', level: 'admin', maxQueries: 1, maxBody: 0 },
  // A WebP of ≤ 120 KB, as sent by the app.
  { method: 'PUT', path: '/v1/admin/coffees/:id/photos/:side', level: 'admin', maxQueries: 6, maxBody: 122_880 },
  // Block A10: remove one photo.
  { method: 'DELETE', path: '/v1/admin/coffees/:id/photos/:side', level: 'adminRecent', maxQueries: 6, maxBody: 0 },
  // Import of a backup file (block 13): check up to 20 rows, create one coffee.
  { method: 'POST', path: '/v1/admin/import/check', level: 'admin', maxQueries: 24, maxBody: 32_000 },
  { method: 'POST', path: '/v1/admin/import', level: 'admin', maxQueries: 16, maxBody: COFFEE_JSON },
  // Export of the published catalog: one file per request, no D1.
  { method: 'GET', path: '/v1/admin/export/file', level: 'admin', maxQueries: 0, maxBody: 0 },
  // Changes users propose to coffees of the catalog
  { method: 'GET', path: '/v1/admin/suggestions/:id', level: 'admin', maxQueries: 5, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/suggestions/:id/apply', level: 'admin', maxQueries: 26, maxBody: 1024 },
  { method: 'POST', path: '/v1/admin/suggestions/:id/reject', level: 'admin', maxQueries: 6, maxBody: 0 },
  // Roasters
  { method: 'GET', path: '/v1/admin/roasters', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/roasters/:id', level: 'admin', maxQueries: 3, maxBody: 0 },
  { method: 'PUT', path: '/v1/admin/roasters/:id', level: 'admin', maxQueries: 6, maxBody: 2048 },
  { method: 'POST', path: '/v1/admin/roasters/:id/merge', level: 'adminRecent', maxQueries: 12, maxBody: 1024 },
  { method: 'POST', path: '/v1/admin/roasters/:id/delete', level: 'adminRecent', maxQueries: 14, maxBody: 0 },
  // Users and reports
  { method: 'GET', path: '/v1/admin/users', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/users/:uid', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/users/:uid/sent', level: 'admin', maxQueries: 3, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/users/:uid/ban', level: 'adminRecent', maxQueries: 3, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/users/:uid/unban', level: 'admin', maxQueries: 3, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/reports', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/reports/:id/resolve', level: 'admin', maxQueries: 5, maxBody: 0 },
  // The panel and the system
  { method: 'GET', path: '/v1/admin/stats', level: 'admin', maxQueries: 5, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/stats/added', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/health', level: 'admin', maxQueries: 2, maxBody: 0 },
  { method: 'GET', path: '/v1/admin/audit', level: 'admin', maxQueries: 1, maxBody: 0 },
  { method: 'POST', path: '/v1/admin/lockdown', level: 'admin', maxQueries: 3, maxBody: 200 },
  { method: 'POST', path: '/v1/admin/publish', level: 'admin', maxQueries: 3, maxBody: 0 },
] as const satisfies readonly AdminRoute[];

type Declared = (typeof ROUTES)[number];
export type AdminRouteKey = Declared extends infer R
  ? R extends { method: infer M extends string; path: infer P extends string }
    ? `${M} ${P}`
    : never
  : never;

export function routeKey(route: Pick<AdminRoute, 'method' | 'path'>): string {
  return `${route.method} ${route.path}`;
}
