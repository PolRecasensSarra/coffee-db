/** Import of a backup file (block 13): the check and the creation of one coffee, against a real local D1. */
import { newUuidV7 } from '@coffee-db/core-ts';
import { seedEan } from '@coffee-db/db/testing';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, START, coffeeBody, coffeeFixture, harness, roasterFixture, row, rows, stat, type Harness } from './helpers.ts';

/** Valid EAN-13 codes, different from the other test files. */
const ean = (i: number) => seedEan(950_000 + i);

let h: Harness;
let made = 0;
const freshId = () => newUuidV7(START - 2_000_000 + ++made);

beforeAll(async () => {
  h = await harness();
});

beforeEach(() => {
  h.clock.now += 1000;
});

async function json<T = Record<string, unknown>>(res: Response, status: number): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(status);
  return (await res.json()) as T;
}

const item = (change: Record<string, unknown> = {}) => ({ key: 'k', id: freshId(), name: 'Anything', roaster: 'Nobody Knows', barcodes: [], ...change });

async function check(...items: Record<string, unknown>[]) {
  return (await json<{ items: Record<string, unknown>[] }>(await h.call('POST', '/v1/admin/import/check', { json: { items } }), 200)).items;
}

describe('POST /v1/admin/import/check', () => {
  it('tells new, similar, existing and imported rows apart, and writes nothing', async () => {
    const roaster = await roasterFixture({ name: 'Check Roasters' });
    const twin = await coffeeFixture({ roaster, name: 'guji natural lot 7', status: 'approved' });
    const coded = await coffeeFixture({ barcode: ean(0), status: 'approved' });
    const imported = coffeeBody();
    expect((await h.call('POST', '/v1/admin/import', { json: imported })).status).toBe(201);
    const manual = await coffeeFixture({ status: 'approved' });

    const results = await check(
      item({ key: 'new', roaster: 'Check Roasters', name: 'completely different' }),
      item({ key: 'unknownRoaster' }),
      item({ key: 'similar', roaster: 'check', name: 'Guji Natural Lot 8' }),
      item({ key: 'sameName', roaster: 'Check Coffee Roasters', name: 'Guji Natural Lot 7 250g' }),
      item({ key: 'sameCode', barcodes: [ean(0)] }),
      item({ key: 'imported', id: imported.id }),
      item({ key: 'otherOrigin', id: manual.id }),
    );
    const by = Object.fromEntries(results.map((r) => [r.key, r]));
    expect(by.new).toEqual({ key: 'new', state: 'new' });
    expect(by.unknownRoaster).toEqual({ key: 'unknownRoaster', state: 'new' });
    expect(by.similar).toMatchObject({ state: 'similar', similar: [{ id: twin.id, status: 'approved' }] });
    expect(by.sameName).toMatchObject({ state: 'exists', coffee: { id: twin.id } });
    expect(by.sameCode).toMatchObject({ state: 'exists', coffee: { id: coded.id } });
    expect(by.imported).toMatchObject({ state: 'imported', coffee: { id: imported.id } });
    expect(by.otherOrigin).toMatchObject({ state: 'exists', coffee: { id: manual.id } });
    expect(h.lastLog().rowsWritten).toBe(0);
  });

  it('ignores codes that never identify a coffee and roaster names without letters', async () => {
    expect(await check(item({ roaster: '!!!', barcodes: ['2000000000000', '123456'] }))).toEqual([{ key: 'k', state: 'new' }]);
  });

  it.each([
    ['no rows', []],
    ['21 rows', Array.from({ length: 21 }, (_, i) => item({ key: String(i) }))],
    ['repeated keys', [item(), item()]],
    ['a field too many', [item({ notes: 'private' })]],
    ['a bad id', [item({ id: 'nope' })]],
  ])('refuses %s', async (_label, items) => {
    expect((await h.call('POST', '/v1/admin/import/check', { json: { items } })).status).toBe(400);
  });

  it('refuses a body that is too large', async () => {
    expect((await h.call('POST', '/v1/admin/import/check', { json: { items: [item({ name: 'x'.repeat(40_000) })] } })).status).toBe(413);
  });
});

describe('POST /v1/admin/import', () => {
  it('creates an approved coffee marked as imported, with its audit row and event, once', async () => {
    const before = await stat('coffees.approved');
    const body = coffeeBody({ roaster: { name: 'Imported Roasters' }, packages: [{ form: 'wholeBean', barcode: ean(1) }] });
    expect(await json(await h.call('POST', '/v1/admin/import', { json: body }), 201)).toMatchObject({ id: body.id, status: 'approved' });
    expect(await row('SELECT status, created_via, created_by, reviewed_by FROM coffees WHERE id = ?', body.id)).toEqual({
      status: 'approved',
      created_via: 'import',
      created_by: null,
      reviewed_by: ADMIN,
    });
    expect(await rows('SELECT action FROM audit_log WHERE coffee_id = ?', body.id)).toEqual([{ action: 'coffee_import' }]);
    expect(await row('SELECT type FROM events WHERE coffee_id = ?', body.id)).toEqual({ type: 'coffee_created' });
    expect(await stat('coffees.approved')).toBe(before + 1);

    expect(await json(await h.call('POST', '/v1/admin/import', { json: body }), 200)).toMatchObject({ id: body.id, status: 'approved', already: true });
    expect(await stat('coffees.approved')).toBe(before + 1);
    expect(await rows('SELECT action FROM audit_log WHERE coffee_id = ?', body.id)).toHaveLength(1);
  });

  it('409 for a taken code and for an id of another origin', async () => {
    await coffeeFixture({ barcode: ean(2), status: 'approved' });
    const taken = await h.call('POST', '/v1/admin/import', { json: coffeeBody({ packages: [{ form: 'wholeBean', barcode: ean(2) }] }) });
    expect(await json(taken, 409)).toMatchObject({ error: 'duplicate' });
    const manual = coffeeBody();
    expect((await h.call('POST', '/v1/admin/coffees', { json: manual })).status).toBe(201);
    expect(await json(await h.call('POST', '/v1/admin/import', { json: manual }), 409)).toMatchObject({ error: 'id_taken' });
  });

  it('refuses private fields and a body that is too large', async () => {
    expect((await h.call('POST', '/v1/admin/import', { json: coffeeBody({ rating: 5 }) })).status).toBe(400);
    expect((await h.call('POST', '/v1/admin/import', { json: coffeeBody({ description: 'x'.repeat(50_000) }) })).status).toBe(413);
  });
});
