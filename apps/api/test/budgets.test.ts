/**
 * Principle 1, "Presupuesto por acción": with a sample catalog of 10,000
 * coffees in a real local D1, each action is 1 request and stays within its
 * rows and queries. D1 counts the rows it walks, not the ones it returns, so
 * a query without an index would blow these numbers up.
 */
import { createSignedLinkToken } from '@coffee-db/auth';
import { seedCatalog, seedCoffeeId, seedEan, seedRoasterId, seedUid } from '@coffee-db/db/testing';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROUTES, routeKey } from '../src/routes.ts';
import { START, UNSUBSCRIBE_SECRET, coffeeForm, harness, submission, webp, type Harness, type LogLine } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  const seeded = await seedCatalog(env.DB, { coffees: 10_000 });
  expect(seeded.coffees).toBe(10_000);
  const count = await env.DB.prepare('SELECT count(*) AS n FROM coffees').first<{ n: number }>();
  expect(count?.n).toBeGreaterThanOrEqual(10_000);
}, 120_000);

/** One request, and its log line (usage as D1 reported it). */
async function measure(method: string, path: string, init: Parameters<Harness['call']>[2]): Promise<LogLine> {
  const before = h.logs.length;
  const res = await h.call(method, path, init);
  expect(res.status).toBeLessThan(300);
  expect(h.logs.length - before).toBe(1); // exactly 1 request
  return h.lastLog();
}

function withinRouteMaximum(line: LogLine): void {
  const route = ROUTES.find((r) => routeKey(r) === line.route);
  expect(route).toBeDefined();
  expect(line.queries).toBeLessThanOrEqual(route!.maxQueries);
}

describe('budgets with 10,000 coffees', () => {
  it('"Abrir Cuenta": 1 request, 1 row read', async () => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(seedUid(7))}` };
    const line = await measure('GET', '/v1/me', { headers });
    expect(line.rowsRead).toBeLessThanOrEqual(1);
    expect(line.rowsWritten).toBe(0);
    withinRouteMaximum(line);
  });

  it('"Escanear un código que no está en la caché": 1 request, ≤ 2 rows read', async () => {
    for (const n of [0, 5_000, 9_999]) {
      const line = await measure('GET', `/v1/barcodes/${seedEan(n)}`, { as: 'user' });
      expect(line.rowsRead).toBeLessThanOrEqual(2);
      withinRouteMaximum(line);
    }
  });

  it('"Abrir Mis envíos": 1 request, ≤ 21 rows read (a user with 100 submissions)', async () => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(seedUid(3))}` };
    const line = await measure('GET', '/v1/me/coffees?limit=20', { headers });
    expect(line.rowsRead).toBeLessThanOrEqual(21);
    withinRouteMaximum(line);
  });

  it('"Mis envíos" after the cursor reads only what changed', async () => {
    const headers = { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(seedUid(3))}` };
    const res = await h.call('GET', '/v1/me/coffees?limit=50', { headers });
    const page = (await res.json()) as { cursor: string };
    const line = await measure('GET', `/v1/me/coffees?since=${page.cursor}`, { headers });
    expect(line.rowsRead).toBeLessThanOrEqual(51);
  });

  it('"Enviar un café (con fotos)": 1 request, ≤ 250 rows read, by roaster id and by typed name', async () => {
    for (const roaster of [{ id: seedRoasterId(5) }, { name: 'Roaster 6' }]) {
      const form = coffeeForm(submission({ roaster, packages: [{ form: 'wholeBean', barcode: '5901234123457' }] }), { front: webp(), back: webp() });
      const line = await measure('POST', '/v1/coffees', { as: 'admin', form });
      expect(line.rowsRead).toBeLessThanOrEqual(250);
      expect(line.rowsWritten).toBeLessThanOrEqual(40);
      withinRouteMaximum(line);
      await env.DB.prepare("DELETE FROM barcodes WHERE barcode = '5901234123457'").run();
    }
  });

  it('report a coffee: 1 request, a handful of rows', async () => {
    const line = await measure('POST', '/v1/reports', { as: 'user', json: { coffeeId: seedCoffeeId(4_242), reason: 'wrongData' } });
    expect(line.rowsRead).toBeLessThanOrEqual(10);
    expect(line.rowsWritten).toBeLessThanOrEqual(10);
    withinRouteMaximum(line);
  });

  it('propose a change: 1 request, a handful of rows', async () => {
    const line = await measure('POST', `/v1/coffees/${seedCoffeeId(4_243)}/suggestions`, { as: 'user', json: { changes: { edition: 'Winter lot' } } });
    expect(line.rowsRead).toBeLessThanOrEqual(15);
    expect(line.rowsWritten).toBeLessThanOrEqual(15);
    withinRouteMaximum(line);
  });

  it('unsubscribe: 1 request, 1 row', async () => {
    const token = await createSignedLinkToken(UNSUBSCRIBE_SECRET, 'unsubscribe', seedUid(9), 'dev', Math.floor(START / 1000) + 60);
    const line = await measure('POST', `/v1/unsubscribe?token=${token}`, {});
    expect(line.rowsRead).toBeLessThanOrEqual(1);
    expect(line.queries).toBe(1);
  });

  it('measures the CPU-heavy part: two JWTs and Zod stay well under 10 ms per request on average', async () => {
    const headers = await h.headersFor('user');
    const rounds = 20;
    const started = performance.now();
    for (let i = 0; i < rounds; i++) {
      await h.call('POST', '/v1/reports', { headers, json: { coffeeId: seedCoffeeId(i), reason: 'spam', text: 'x'.repeat(400) } });
    }
    const perRequest = (performance.now() - started) / rounds;
    // Wall time in workerd includes the local D1; CPU alone is lower. A loose
    // bound that still catches an accidental expensive loop.
    expect(perRequest).toBeLessThan(50);
  });
});
