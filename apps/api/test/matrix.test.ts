/**
 * Block 5 "Hecho cuando": every route, every user type, a positive and a
 * negative answer. The table is typed by RouteKey, so a new route without a
 * row here does not compile, and the last test fails if a row has no 2xx or
 * no 4xx case.
 */
import { createSignedLinkToken } from '@coffee-db/auth';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, routeKey, type RouteKey } from '../src/routes.ts';
import { BANNED_UID, workflowClaims, START, UNSUBSCRIBE_SECRET, USER_TYPES, USER_UID, banUser, coffeeFixture, coffeeForm, harness, librarySql, submission, sql, webp, type Harness, type UserType } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await banUser(BANNED_UID);
  await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, ?)', USER_UID, START);
});

// DELETE /v1/me deletes the banned user too: ban them again for the next rows.
afterEach(async () => {
  await banUser(BANNED_UID);
});

interface Row {
  request(): Promise<{ path: string; json?: unknown; form?: FormData }>;
  /** Expected status for each user type. */
  expect: Record<UserType, number>;
  /** For routes whose positive case is not a user type (public, internal). */
  positive?(): Promise<Response>;
}

const signedIn = (ok: number, unverified = ok, banned = ok): Record<UserType, number> => ({
  anonymous: 401,
  noAppCheck: 401,
  otherEnv: 401,
  unverified,
  user: ok,
  author: ok,
  banned,
  admin: ok,
});

const every = (status: number): Record<UserType, number> =>
  Object.fromEntries(USER_TYPES.map((type) => [type, status])) as Record<UserType, number>;

const unsubscribeToken = () => createSignedLinkToken(UNSUBSCRIBE_SECRET, 'unsubscribe', USER_UID, 'dev', Math.floor(START / 1000) + 3600);

/** An internal route: every user type is refused; its own workflow gets in. */
function internal(method: string, path: string, workflow: string, json?: unknown): Row {
  return {
    request: async () => ({ path, ...(json === undefined ? {} : { json }) }),
    expect: every(401),
    positive: async () =>
      h.call(method, path, { headers: { Authorization: `Bearer ${await h.github(workflowClaims(workflow))}` }, ...(json === undefined ? {} : { json }) }),
  };
}

const MATRIX: Record<RouteKey, Row> = {
  'GET /v1/me': { request: async () => ({ path: '/v1/me' }), expect: signedIn(200) },
  'PATCH /v1/me': { request: async () => ({ path: '/v1/me', json: { notifyByEmail: true } }), expect: signedIn(200) },
  'DELETE /v1/me': { request: async () => ({ path: '/v1/me' }), expect: signedIn(200) },
  'GET /v1/me/coffees': { request: async () => ({ path: '/v1/me/coffees' }), expect: signedIn(200) },
  'GET /v1/barcodes/:ean': { request: async () => ({ path: '/v1/barcodes/4006381333931' }), expect: signedIn(200) },
  'POST /v1/coffees': {
    request: async () => ({ path: '/v1/coffees', form: coffeeForm(submission()) }),
    expect: signedIn(201, 403, 403),
  },
  'POST /v1/reports': {
    request: async () => ({ path: '/v1/reports', json: { coffeeId: await coffeeFixture(), reason: 'spam' } }),
    expect: signedIn(201, 403, 403),
  },
  'POST /v1/coffees/:id/suggestions': {
    request: async () => ({ path: `/v1/coffees/${await coffeeFixture({ status: 'approved' })}/suggestions`, json: { changes: { edition: 'Winter lot' } } }),
    expect: signedIn(201, 403, 403),
  },
  'POST /v1/library/sync': {
    request: async () => ({ path: '/v1/library/sync', json: { cursor: null, changes: [{ kind: 'coffee', id: 'matrix-1', data: { name: 'x' } }] } }),
    expect: signedIn(200),
  },
  // The photo routes need a coffee of the library and a WebP body: the positive case brings both.
  'PUT /v1/library/photos/:coffeeId': {
    request: async () => ({ path: '/v1/library/photos/matrix-photo' }),
    expect: signedIn(415),
    positive: async () => {
      await sql('DELETE FROM settings');
      await librarySql("INSERT OR REPLACE INTO items (uid, kind, id, data, updated_at) VALUES (?, 'coffee', 'matrix-photo', '{}', ?)", USER_UID, START);
      return h.call('PUT', '/v1/library/photos/matrix-photo', { as: 'user', headers: { 'Content-Type': 'image/webp' }, body: webp() });
    },
  },
  'GET /v1/library/photos/:coffeeId': {
    request: async () => ({ path: '/v1/library/photos/matrix-none' }),
    expect: signedIn(404),
    positive: async () => {
      await sql('DELETE FROM settings');
      await librarySql("INSERT OR REPLACE INTO items (uid, kind, id, data, updated_at) VALUES (?, 'coffee', 'matrix-photo', '{}', ?)", USER_UID, START);
      await h.call('PUT', '/v1/library/photos/matrix-photo', { as: 'user', headers: { 'Content-Type': 'image/webp' }, body: webp() });
      return h.call('GET', '/v1/library/photos/matrix-photo', { as: 'user' });
    },
  },
  'DELETE /v1/library/photos/:coffeeId': { request: async () => ({ path: '/v1/library/photos/matrix-none' }), expect: signedIn(200) },
  'GET /v1/unsubscribe': {
    request: async () => ({ path: '/v1/unsubscribe' }),
    expect: every(400),
    positive: async () => h.call('GET', `/v1/unsubscribe?token=${await unsubscribeToken()}`),
  },
  'POST /v1/unsubscribe': {
    request: async () => ({ path: '/v1/unsubscribe?token=forged' }),
    expect: every(400),
    positive: async () => h.call('POST', `/v1/unsubscribe?token=${await unsubscribeToken()}`),
  },
  'GET /v1/internal/changes': internal('GET', '/v1/internal/changes?kind=coffees', 'publish.yml'),
  'GET /v1/internal/photos': internal('GET', '/v1/internal/photos?ids=0199ffff-0000-7000-8000-000000000001', 'publish.yml'),
  'GET /v1/internal/popular': internal('GET', '/v1/internal/popular', 'publish.yml'),
  'POST /v1/internal/publish/complete': internal('POST', '/v1/internal/publish/complete', 'publish.yml', {
    version: 1,
    startedAt: 0,
    until: 0,
    cursor: { coffees: '', roasters: '' },
    slugs: [],
    photos: [],
  }),
  'GET /v1/internal/state': internal('GET', '/v1/internal/state', 'publish.yml'),
  'POST /v1/internal/jobs/report': internal('POST', '/v1/internal/jobs/report', 'daily.yml', { job: 'daily', startedAt: 0, ok: true }),
  'GET /v1/internal/events': internal('GET', '/v1/internal/events', 'publish.yml'),
  'POST /v1/internal/events/ack': internal('POST', '/v1/internal/events/ack', 'publish.yml', { ids: ['0199ffff-0000-7000-8000-000000000001'] }),
  'GET /v1/internal/export': internal('GET', '/v1/internal/export?db=catalog&table=meta', 'daily.yml'),
  'POST /v1/internal/accounts/reconcile': internal('POST', '/v1/internal/accounts/reconcile', 'daily.yml', { uids: ['nobody-here'] }),
  'POST /v1/internal/lockdown': internal('POST', '/v1/internal/lockdown', 'lockdown.yml', { enabled: false }),
  'GET /v1/internal/ping': {
    request: async () => ({ path: '/v1/internal/ping' }),
    expect: every(401),
    positive: async () => h.call('GET', '/v1/internal/ping', { headers: { Authorization: `Bearer ${await h.github()}` } }),
  },
};

describe.each(ROUTES.map((route) => [routeKey(route), route] as const))('%s', (key, route) => {
  const row = MATRIX[key as RouteKey];

  it.each([...USER_TYPES])('as %s', async (type) => {
    const { path, json, form } = await row.request();
    const res = await h.call(route.method, path, { as: type, ...(json === undefined ? {} : { json }), ...(form === undefined ? {} : { form }) });
    expect(res.status).toBe(row.expect[type]);
  });

  if (row.positive !== undefined) {
    it('positive case', async () => {
      const res = await row.positive!();
      expect(res.status).toBeLessThan(300);
    });
  }
});

describe('coverage of the matrix', () => {
  it('every route has at least one 2xx and one 4xx case', () => {
    for (const route of ROUTES) {
      const row = MATRIX[routeKey(route) as RouteKey];
      const statuses = Object.values(row.expect);
      expect(statuses.some((s) => s < 300) || row.positive !== undefined, routeKey(route)).toBe(true);
      expect(statuses.some((s) => s >= 400 && s < 500), routeKey(route)).toBe(true);
    }
  });
});
