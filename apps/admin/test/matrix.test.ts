/**
 * Block 5 "Hecho cuando", admin side: every route × every kind of caller.
 * The table is typed by AdminRouteKey, so a new route without a row does
 * not compile; each row has a positive case and a negative one as admin.
 */
import { totpCode } from '@coffee-db/auth';
import { newUuidV7 } from '@coffee-db/core-ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, routeKey, type AdminRouteKey } from '../src/routes.ts';
import { CALLERS, SECRET, coffeeBody, coffeeFixture, harness, roasterFixture, rows, sql, webp, type CallInit, type Caller, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness({ CONTENT: { fetch: () => Promise.resolve(new Response('{}')) } });
});

interface Req extends CallInit {
  path: string;
}

interface Row {
  /** A request that succeeds as admin (fresh fixtures each time). */
  ok(): Promise<Req>;
  okStatus?: number;
  /** A request an admin gets a 4xx for. */
  bad(): Promise<Req>;
  badStatus: number;
}

const UNKNOWN = '0199ffff-0000-7000-8000-00000000f00d';

async function report(): Promise<string> {
  const coffee = await coffeeFixture({ status: 'approved' });
  const id = newUuidV7(Date.now());
  await sql("INSERT INTO reports (id, coffee_id, reason, created_by, created_at) VALUES (?, ?, 'spam', NULL, ?)", id, coffee.id, 1);
  return id;
}

async function suggestion(): Promise<{ id: string; updatedAt: number }> {
  const coffee = await coffeeFixture({ status: 'approved' });
  const id = newUuidV7(Date.now());
  await sql("INSERT INTO suggestions (id, coffee_id, created_by, changes, base, created_at, updated_at) VALUES (?, ?, NULL, ?, '{}', 1, 1)", id, coffee.id, JSON.stringify({ edition: 'Winter lot' }));
  return { id, updatedAt: coffee.updatedAt };
}

const MATRIX: Record<AdminRouteKey, Row> = {
  'GET /v1/admin/suggestions/:id': { ok: async () => ({ path: `/v1/admin/suggestions/${(await suggestion()).id}` }), bad: async () => ({ path: `/v1/admin/suggestions/${UNKNOWN}` }), badStatus: 404 },
  'POST /v1/admin/suggestions/:id/apply': {
    ok: async () => {
      const s = await suggestion();
      return { path: `/v1/admin/suggestions/${s.id}/apply`, json: { fields: ['edition'] }, ifMatch: s.updatedAt };
    },
    bad: async () => ({ path: `/v1/admin/suggestions/${UNKNOWN}/apply`, json: { fields: ['edition'] }, ifMatch: 1 }),
    badStatus: 404,
  },
  'POST /v1/admin/suggestions/:id/reject': {
    ok: async () => ({ path: `/v1/admin/suggestions/${(await suggestion()).id}/reject` }),
    bad: async () => ({ path: `/v1/admin/suggestions/${UNKNOWN}/reject` }),
    badStatus: 404,
  },
  'POST /v1/admin/session': {
    ok: async () => ({ path: '/v1/admin/session', json: { code: await totpCode(SECRET, Math.floor(h.clock.now / 1000)) } }),
    bad: async () => ({ path: '/v1/admin/session', json: { code: 'nope', more: 1 } }),
    badStatus: 400,
  },
  'DELETE /v1/admin/session': { ok: async () => ({ path: '/v1/admin/session' }), bad: async () => ({ path: '/v1/admin/session', body: 'x', headers: { 'Content-Length': '1' } }), badStatus: 413 },
  'GET /v1/admin/whoami': { ok: async () => ({ path: '/v1/admin/whoami' }), bad: async () => ({ path: '/v1/admin/whoami/extra' }), badStatus: 404 },
  'GET /v1/admin/queue': { ok: async () => ({ path: '/v1/admin/queue' }), bad: async () => ({ path: '/v1/admin/queue?cursor=x' }), badStatus: 400 },
  'GET /v1/admin/coffees': { ok: async () => ({ path: '/v1/admin/coffees?status=pending' }), bad: async () => ({ path: '/v1/admin/coffees' }), badStatus: 400 },
  'POST /v1/admin/coffees': { ok: async () => ({ path: '/v1/admin/coffees', json: coffeeBody() }), okStatus: 201, bad: async () => ({ path: '/v1/admin/coffees', json: {} }), badStatus: 400 },
  'POST /v1/admin/coffees/approve-batch': {
    ok: async () => ({ path: '/v1/admin/coffees/approve-batch', json: { ids: [(await coffeeFixture()).id] } }),
    bad: async () => ({ path: '/v1/admin/coffees/approve-batch', json: { ids: [UNKNOWN] } }),
    badStatus: 409,
  },
  'POST /v1/admin/coffees/batch-edit': {
    ok: async () => ({ path: '/v1/admin/coffees/batch-edit', json: { ids: [(await coffeeFixture()).id], discontinued: true } }),
    bad: async () => ({ path: '/v1/admin/coffees/batch-edit', json: { ids: [UNKNOWN] } }),
    badStatus: 400,
  },
  'POST /v1/admin/coffees/delete-batch': {
    ok: async () => ({ path: '/v1/admin/coffees/delete-batch', json: { ids: [(await coffeeFixture()).id] } }),
    bad: async () => ({ path: '/v1/admin/coffees/delete-batch', json: { ids: [UNKNOWN] } }),
    badStatus: 409,
  },
  'POST /v1/admin/coffees/restore-batch': {
    ok: async () => ({ path: '/v1/admin/coffees/restore-batch', json: { ids: [(await coffeeFixture({ status: 'deleted' })).id] } }),
    bad: async () => ({ path: '/v1/admin/coffees/restore-batch', json: { ids: [UNKNOWN] } }),
    badStatus: 409,
  },
  'POST /v1/admin/coffees/:id/erase': {
    ok: async () => {
      const c = await coffeeFixture({ status: 'deleted' });
      return { path: `/v1/admin/coffees/${c.id}/erase`, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}/erase`, ifMatch: c.updatedAt };
    },
    badStatus: 409,
  },
  'GET /v1/admin/coffees/:id': { ok: async () => ({ path: `/v1/admin/coffees/${(await coffeeFixture()).id}` }), bad: async () => ({ path: `/v1/admin/coffees/${UNKNOWN}` }), badStatus: 404 },
  'PUT /v1/admin/coffees/:id': {
    ok: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}`, json: coffeeBody({ id: c.id, roaster: { id: c.roaster } }), ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}`, json: coffeeBody({ id: c.id, roaster: { id: c.roaster } }) };
    },
    badStatus: 428,
  },
  'POST /v1/admin/coffees/:id/approve': {
    ok: async () => {
      const c = await coffeeFixture();
      return { path: `/v1/admin/coffees/${c.id}/approve`, ifMatch: c.updatedAt };
    },
    bad: async () => ({ path: `/v1/admin/coffees/${UNKNOWN}/approve`, ifMatch: 1 }),
    badStatus: 404,
  },
  'POST /v1/admin/coffees/:id/reject': {
    ok: async () => {
      const c = await coffeeFixture();
      return { path: `/v1/admin/coffees/${c.id}/reject`, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture();
      return { path: `/v1/admin/coffees/${c.id}/reject`, ifMatch: c.updatedAt - 5 };
    },
    badStatus: 409,
  },
  'POST /v1/admin/coffees/:id/delete': {
    ok: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}/delete`, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture({ status: 'deleted' });
      return { path: `/v1/admin/coffees/${c.id}/delete`, ifMatch: c.updatedAt };
    },
    badStatus: 409,
  },
  'POST /v1/admin/coffees/:id/restore': {
    ok: async () => {
      const c = await coffeeFixture({ status: 'deleted' });
      return { path: `/v1/admin/coffees/${c.id}/restore`, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}/restore`, ifMatch: c.updatedAt };
    },
    badStatus: 409,
  },
  'POST /v1/admin/coffees/:id/merge': {
    ok: async () => {
      const [a, b] = [await coffeeFixture({ status: 'approved' }), await coffeeFixture({ status: 'approved' })];
      return { path: `/v1/admin/coffees/${a.id}/merge`, ifMatch: a.updatedAt, json: { into: b.id, intoUpdatedAt: b.updatedAt } };
    },
    bad: async () => {
      const a = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${a.id}/merge`, ifMatch: a.updatedAt, json: { into: a.id, intoUpdatedAt: a.updatedAt } };
    },
    badStatus: 400,
  },
  'GET /v1/admin/coffees/:id/photos/:side': {
    ok: async () => {
      const c = await coffeeFixture();
      await sql("INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'front', ?)", c.id, webp());
      return { path: `/v1/admin/coffees/${c.id}/photos/front` };
    },
    bad: async () => ({ path: `/v1/admin/coffees/${UNKNOWN}/photos/front` }),
    badStatus: 404,
  },
  'PUT /v1/admin/coffees/:id/photos/:side': {
    ok: async () => {
      const c = await coffeeFixture();
      return { path: `/v1/admin/coffees/${c.id}/photos/back`, body: webp(), headers: { 'Content-Type': 'image/webp' }, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture();
      return { path: `/v1/admin/coffees/${c.id}/photos/back`, body: webp(), headers: { 'Content-Type': 'image/webp' } };
    },
    badStatus: 428,
  },
  'DELETE /v1/admin/coffees/:id/photos/:side': {
    ok: async () => {
      const c = await coffeeFixture({ status: 'approved' });
      return { path: `/v1/admin/coffees/${c.id}/photos/front`, ifMatch: c.updatedAt };
    },
    bad: async () => {
      const c = await coffeeFixture({ status: 'rejected' });
      return { path: `/v1/admin/coffees/${c.id}/photos/front`, ifMatch: c.updatedAt };
    },
    badStatus: 409,
  },
  'POST /v1/admin/import/check': {
    ok: async () => ({ path: '/v1/admin/import/check', json: { items: [{ key: 'a', id: newUuidV7(1), name: 'x', roaster: 'y', barcodes: [] }] } }),
    bad: async () => ({ path: '/v1/admin/import/check', json: { items: [] } }),
    badStatus: 400,
  },
  'POST /v1/admin/import': { ok: async () => ({ path: '/v1/admin/import', json: coffeeBody() }), okStatus: 201, bad: async () => ({ path: '/v1/admin/import', json: {} }), badStatus: 400 },
  'GET /v1/admin/export/file': {
    ok: async () => ({ path: '/v1/admin/export/file?path=data/version.json' }),
    bad: async () => ({ path: '/v1/admin/export/file?path=data/../private/state.json' }),
    badStatus: 400,
  },
  'GET /v1/admin/not-duplicates': { ok: async () => ({ path: '/v1/admin/not-duplicates' }), bad: async () => ({ path: '/v1/admin/not-duplicates/extra' }), badStatus: 404 },
  'POST /v1/admin/not-duplicates': {
    ok: async () => ({ path: '/v1/admin/not-duplicates', json: { first: (await coffeeFixture()).id, second: (await coffeeFixture()).id } }),
    bad: async () => ({ path: '/v1/admin/not-duplicates', json: { first: UNKNOWN, second: (await coffeeFixture()).id } }),
    badStatus: 404,
  },
  'DELETE /v1/admin/not-duplicates': {
    ok: async () => ({ path: '/v1/admin/not-duplicates', json: { first: (await coffeeFixture()).id, second: (await coffeeFixture()).id } }),
    bad: async () => ({ path: '/v1/admin/not-duplicates', json: { first: UNKNOWN, second: UNKNOWN } }),
    badStatus: 400,
  },
  'GET /v1/admin/roasters': { ok: async () => ({ path: '/v1/admin/roasters?q=Fixture' }), bad: async () => ({ path: '/v1/admin/roasters?q=' }), badStatus: 400 },
  'GET /v1/admin/roasters/:id': { ok: async () => ({ path: `/v1/admin/roasters/${await roasterFixture()}` }), bad: async () => ({ path: `/v1/admin/roasters/${UNKNOWN}` }), badStatus: 404 },
  'PUT /v1/admin/roasters/:id': {
    ok: async () => {
      const id = await roasterFixture();
      const at = (await (await h.call('GET', `/v1/admin/roasters/${id}`)).json()) as { updatedAt: number };
      return { path: `/v1/admin/roasters/${id}`, json: { name: `Renamed ${id}` }, ifMatch: at.updatedAt };
    },
    bad: async () => ({ path: `/v1/admin/roasters/${await roasterFixture()}`, json: { name: 'x', extra: true }, ifMatch: 1 }),
    badStatus: 400,
  },
  'POST /v1/admin/roasters/:id/delete': {
    ok: async () => {
      const id = await roasterFixture();
      const at = (await (await h.call('GET', `/v1/admin/roasters/${id}`)).json()) as { updatedAt: number };
      return { path: `/v1/admin/roasters/${id}/delete`, ifMatch: at.updatedAt };
    },
    bad: async () => ({ path: `/v1/admin/roasters/${UNKNOWN}/delete`, ifMatch: 1 }),
    badStatus: 404,
  },
  'POST /v1/admin/roasters/:id/merge': {
    ok: async () => {
      const [a, b] = [await roasterFixture(), await roasterFixture()];
      const at = (await (await h.call('GET', `/v1/admin/roasters/${a}`)).json()) as { updatedAt: number };
      return { path: `/v1/admin/roasters/${a}/merge`, json: { into: b }, ifMatch: at.updatedAt };
    },
    bad: async () => ({ path: `/v1/admin/roasters/${UNKNOWN}/merge`, json: { into: await roasterFixture() }, ifMatch: 1 }),
    badStatus: 404,
  },
  'GET /v1/admin/barcodes/:code': {
    ok: async () => {
      const held = await rows('SELECT 1 FROM barcodes WHERE barcode = ?', '5000112637922');
      if (held.length === 0) await coffeeFixture({ barcode: '5000112637922' });
      return { path: '/v1/admin/barcodes/5000112637922' };
    },
    bad: async () => ({ path: '/v1/admin/barcodes/not-a-code' }),
    badStatus: 404,
  },
  'GET /v1/admin/users': { ok: async () => ({ path: '/v1/admin/users' }), bad: async () => ({ path: '/v1/admin/users?cursor=x' }), badStatus: 400 },
  'GET /v1/admin/users/:uid': {
    ok: async () => {
      await coffeeFixture({ author: 'matrix-user' });
      return { path: '/v1/admin/users/matrix-user' };
    },
    bad: async () => ({ path: '/v1/admin/users/nobody-at-all' }),
    badStatus: 404,
  },
  'GET /v1/admin/users/:uid/sent': { ok: async () => ({ path: '/v1/admin/users/matrix-user/sent' }), bad: async () => ({ path: '/v1/admin/users/bad%20uid/sent' }), badStatus: 404 },
  'POST /v1/admin/users/:uid/ban': { ok: async () => ({ path: '/v1/admin/users/matrix-ban/ban' }), bad: async () => ({ path: '/v1/admin/users/bad%20uid/ban' }), badStatus: 404 },
  'POST /v1/admin/users/:uid/unban': { ok: async () => ({ path: '/v1/admin/users/matrix-ban/unban' }), bad: async () => ({ path: '/v1/admin/users/bad%20uid/unban' }), badStatus: 404 },
  'GET /v1/admin/reports': { ok: async () => ({ path: '/v1/admin/reports' }), bad: async () => ({ path: '/v1/admin/reports?cursor=x' }), badStatus: 400 },
  'POST /v1/admin/reports/:id/resolve': {
    ok: async () => ({ path: `/v1/admin/reports/${await report()}/resolve` }),
    bad: async () => ({ path: `/v1/admin/reports/${UNKNOWN}/resolve` }),
    badStatus: 404,
  },
  'GET /v1/admin/stats': { ok: async () => ({ path: '/v1/admin/stats' }), bad: async () => ({ path: '/v1/admin/stats', body: 'x', headers: { 'Content-Length': '1' } }), badStatus: 404 },
  'GET /v1/admin/stats/added': { ok: async () => ({ path: '/v1/admin/stats/added' }), bad: async () => ({ path: '/v1/admin/stats/addedz' }), badStatus: 404 },
  'GET /v1/admin/health': { ok: async () => ({ path: '/v1/admin/health' }), bad: async () => ({ path: '/v1/admin/healthz' }), badStatus: 404 },
  'GET /v1/admin/audit': { ok: async () => ({ path: '/v1/admin/audit' }), bad: async () => ({ path: '/v1/admin/audit?cursor=1' }), badStatus: 400 },
  'POST /v1/admin/lockdown': { ok: async () => ({ path: '/v1/admin/lockdown', json: { enabled: false } }), bad: async () => ({ path: '/v1/admin/lockdown', json: { enabled: 'yes' } }), badStatus: 400 },
  'POST /v1/admin/publish': { ok: async () => ({ path: '/v1/admin/publish' }), bad: async () => ({ path: '/v1/admin/publish', body: 'x', headers: { 'Content-Length': '1' } }), badStatus: 413 },
};

function expected(level: string, caller: Caller, okStatus: number): number {
  if (caller === 'anonymous') return 401;
  if (caller === 'notAdmin' || caller === 'unverified') return 403;
  if (level === 'adminToken') return okStatus;
  if (caller === 'noSecondFactor') return 401;
  if (caller === 'staleLogin' && level === 'adminRecent') return 401;
  return okStatus;
}

describe.each(ROUTES.map((route) => [routeKey(route), route] as const))('%s', (key, route) => {
  const matrixRow = MATRIX[key as AdminRouteKey];

  it.each([...CALLERS])('as %s', async (caller) => {
    const { path, ...init } = await matrixRow.ok();
    const res = await h.call(route.method, path, { ...init, as: caller });
    expect(res.status, await res.clone().text()).toBe(expected(route.level, caller, matrixRow.okStatus ?? 200));
  });

  it(`as admin, a bad request is a ${matrixRow.badStatus}`, async () => {
    const { path, ...init } = await matrixRow.bad();
    const method = key === 'GET /v1/admin/stats' ? 'POST' : route.method;
    expect((await h.call(method, path, init)).status).toBe(matrixRow.badStatus);
  });
});

describe('the log line', () => {
  it('names the route, never the uid', async () => {
    await h.call('GET', '/v1/admin/stats');
    expect(h.lastLog()).toMatchObject({ route: 'GET /v1/admin/stats', status: 200 });
    expect(JSON.stringify(h.lastLog())).not.toContain('admin-uid');
  });
});
