/** Principle 1 with 10,000 sample coffees: what the busiest admin screens cost. */
import { env } from 'cloudflare:workers';
import { newUuidV7 } from '@coffee-db/core-ts';
import { seedCatalog, seedCoffeeId, seedEan } from '@coffee-db/db/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { harness, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await seedCatalog(env.DB, { coffees: 10_000 });
}, 120_000);

describe('budgets (10,000 coffees)', () => {
  it('the queue page reads about a page', async () => {
    expect((await h.call('GET', '/v1/admin/queue')).status).toBe(200);
    expect(h.lastLog().queries).toBeLessThanOrEqual(6);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(100);
  });

  // Text anywhere in the name can't use the name index: one pass over the
  // coffees of that state. Fine for the admin (a few searches a day).
  it('search by text in the name reads the coffees of that state once', async () => {
    expect((await h.call('GET', '/v1/admin/coffees?status=approved&q=coffee%2099')).status).toBe(200);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(20_100); // the search, plus one pass to count what it finds (first page only)
  });

  // Each row also reads its roaster, for the name shown next to the coffee.
  // The first page also counts the coffees of that state (one pass), so the panel can show the total.
  it('a state list reads about a page, plus one pass to count', async () => {
    expect((await h.call('GET', '/v1/admin/coffees?status=approved')).status).toBe(200);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(10_200);
    expect((await h.call('GET', '/v1/admin/coffees?status=approved&cursor=added_new:0:9999999999999%7C00000000-0000-7000-8000-000000000000')).status).toBe(200);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(160);
  });

  it('the card of a coffee with 20 siblings', async () => {
    expect((await h.call('GET', `/v1/admin/coffees/${seedCoffeeId(10)}`)).status).toBe(200);
    expect(h.lastLog().queries).toBeLessThanOrEqual(6);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(150);
  });

  it('approving a lot of 50 stays small', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => seedCoffeeId(i * 10 + 1000));
    const res = await h.call('POST', '/v1/admin/coffees/approve-batch', { json: { ids } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(h.lastLog().queries).toBeLessThanOrEqual(10);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(1500);
  });

  it('checking 20 rows of an import, each of another roaster with 20 coffees', async () => {
    const items = [];
    for (let i = 0; i < 20; i++) {
      const found = await env.DB.prepare('SELECT r.name FROM coffees c JOIN roasters r ON r.id = c.roaster_id WHERE c.id = ?')
        .bind(seedCoffeeId(i * 20 + 10))
        .first<{ name: string }>();
      items.push({ key: String(i), id: newUuidV7(i + 1), name: `Coffee ${i}`, roaster: found!.name, barcodes: [seedEan(i)] });
    }
    const res = await h.call('POST', '/v1/admin/import/check', { json: { items } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(h.lastLog().queries).toBeLessThanOrEqual(24);
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(1500);
    expect(h.lastLog().rowsWritten).toBe(0);
  });

  it('stats and health do not count rows', async () => {
    await h.call('GET', '/v1/admin/stats');
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(20);
    // A dozen keys of `meta` since block 7, each read by primary key.
    await h.call('GET', '/v1/admin/health');
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(40);
  });
});
