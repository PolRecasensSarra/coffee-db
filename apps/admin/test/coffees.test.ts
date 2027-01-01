/** Coffees in the admin API (block 5.6), against a real local D1. */
import { coffeeNameKey, newUuidV7 } from '@coffee-db/core-ts';
import { seedEan } from '@coffee-db/db/testing';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, coffeeBody, coffeeFixture, harness, roasterFixture, row, rows, sql, stat, webp, type Harness } from './helpers.ts';

/** Valid EAN-13 codes (check digit right), different from the other test files. */
const ean = (i: number) => seedEan(900_000 + i);

let h: Harness;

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

async function auditsFor(coffee: string): Promise<{ action: string; admin_uid: string }[]> {
  return rows('SELECT action, admin_uid FROM audit_log WHERE coffee_id = ? ORDER BY created_at, id', coffee);
}

describe('GET /v1/admin/queue', () => {
  it('lists pending coffees oldest first, pages them, and shows the counters', async () => {
    await sql("INSERT INTO stats (key, value, updated_at) VALUES ('coffees.pending', 7, 1) ON CONFLICT (key) DO UPDATE SET value = 7");
    const roaster = await roasterFixture({ name: 'Queue Roasters' });
    const a = await coffeeFixture({ roaster });
    const b = await coffeeFixture({ roaster });
    await coffeeFixture({ roaster, status: 'approved' });
    const all: string[] = [];
    let cursor = '';
    for (let page = 0; page < 50; page++) {
      const body = await json<{ items: { id: string; roasterName: string }[]; cursor: string; more: boolean; counts: Record<string, number> }>(
        await h.call('GET', `/v1/admin/queue?limit=2${cursor === '' ? '' : `&cursor=${cursor}`}`),
        200,
      );
      expect(body.counts.pending).toBe(7);
      all.push(...body.items.map((item) => item.id));
      if (!body.more) break;
      cursor = body.cursor;
    }
    expect(all.indexOf(a.id)).toBeLessThan(all.indexOf(b.id));
    expect(new Set(all).size).toBe(all.length);
  });

  it('carries the possible duplicates of each coffee', async () => {
    const twin = await coffeeFixture({ status: 'approved' });
    const coffee = await coffeeFixture();
    await sql('UPDATE coffees SET possible_duplicates = ?, created_at = 0 WHERE id = ?', JSON.stringify([{ id: twin.id }]), coffee.id);
    const body = await json<{ items: { id: string; possibleDuplicates: { id: string }[] }[] }>(await h.call('GET', '/v1/admin/queue?limit=1'), 200);
    expect(body.items[0]).toMatchObject({ id: coffee.id, possibleDuplicates: [{ id: twin.id }] });
  });

  it('carries what the automatic filter found, in coffees and in changes', async () => {
    const coffee = await coffeeFixture();
    await sql('UPDATE coffees SET offensive_words = ?, created_at = 0 WHERE id = ?', '["mierda"]', coffee.id);
    const approved = await coffeeFixture({ status: 'approved' });
    const suggestion = newUuidV7(h.clock.now);
    await sql(
      "INSERT INTO suggestions (id, coffee_id, created_by, changes, base, created_at, updated_at, offensive_words) VALUES (?, ?, NULL, ?, '{}', 1, 1, ?)",
      suggestion,
      approved.id,
      JSON.stringify({ name: 'Café de mierda' }),
      '["mierda"]',
    );
    const body = await json<{ items: { id: string; offensiveWords: string[] | null }[] }>(await h.call('GET', '/v1/admin/queue?limit=50'), 200);
    expect(body.items.find((item) => item.id === coffee.id)?.offensiveWords).toEqual(['mierda']);
    expect(body.items.find((item) => item.id === suggestion)?.offensiveWords).toEqual(['mierda']);
    expect(body.items.find((item) => item.id === approved.id)).toBeUndefined();
    const clean = await coffeeFixture();
    const again = await json<{ items: { id: string; offensiveWords: string[] | null }[] }>(await h.call('GET', '/v1/admin/queue?limit=50'), 200);
    expect(again.items.find((item) => item.id === clean.id)?.offensiveWords).toBeNull();
  });

  it('refuses a bad cursor', async () => {
    expect((await h.call('GET', '/v1/admin/queue?cursor=nope')).status).toBe(400);
  });
});

describe('GET /v1/admin/barcodes/:code', () => {
  it('says which coffee holds a code, and 404 for one nobody holds', async () => {
    const { id } = await coffeeFixture({ barcode: '96385074' });
    expect(await json(await h.call('GET', '/v1/admin/barcodes/96385074'), 200)).toEqual({ barcode: '96385074', coffeeId: id });
    expect((await h.call('GET', '/v1/admin/barcodes/12345670')).status).toBe(404);
  });
});

describe('GET /v1/admin/coffees', () => {
  it('gives each coffee its roaster name and whether it has a front photo', async () => {
    const roaster = await roasterFixture({ name: 'Listrow Roasters' });
    const { id } = await coffeeFixture({ roaster, name: 'listrow cafe', status: 'rejected' });
    for (const url of ['/v1/admin/coffees?status=rejected&q=listrow', '/v1/admin/coffees?status=rejected']) {
      const body = await json<{ items: { id: string; roasterName: string | null; hasFrontPhoto: boolean }[] }>(await h.call('GET', url), 200);
      const row = body.items.find((item) => item.id === id);
      expect(row?.roasterName).toBe('Listrow Roasters');
      expect(row?.hasFrontPhoto).toBe(false);
    }
  });

  it('says whether each coffee is discontinued', async () => {
    const roaster = await roasterFixture();
    const { id: gone } = await coffeeFixture({ roaster, name: 'discrow gone', status: 'rejected', discontinued: true });
    const { id: sold } = await coffeeFixture({ roaster, name: 'discrow sold', status: 'rejected' });
    const body = await json<{ items: { id: string; discontinued: boolean }[] }>(await h.call('GET', '/v1/admin/coffees?status=rejected&q=discrow'), 200);
    expect(body.items.find((item) => item.id === gone)?.discontinued).toBe(true);
    expect(body.items.find((item) => item.id === sold)?.discontinued).toBe(false);
  });

  it('searches by name prefix in any state, without accents', async () => {
    const roaster = await roasterFixture();
    const { id } = await coffeeFixture({ roaster, name: 'zebra cafe uno', status: 'rejected' });
    const body = await json<{ items: { id: string }[] }>(await h.call('GET', '/v1/admin/coffees?status=rejected&q=Zébra'), 200);
    expect(body.items.map((item) => item.id)).toContain(id);
  });

  it('finds the text anywhere in the name, not only at the start', async () => {
    const roaster = await roasterFixture();
    const { id } = await coffeeFixture({ roaster, name: 'El Cerro Azul', status: 'rejected' });
    for (const q of ['cerro', 'Cerro Azul', 'azul', 'erro']) {
      const body = await json<{ items: { id: string }[] }>(await h.call('GET', `/v1/admin/coffees?status=rejected&q=${encodeURIComponent(q)}`), 200);
      expect(body.items.map((item) => item.id), q).toContain(id);
    }
  });

  it('finds every coffee of a roaster by any part of the roaster name, and counts them', async () => {
    const roaster = await roasterFixture({ name: 'El Quokkífico' });
    const { id: one } = await coffeeFixture({ roaster, name: 'La Laguna', status: 'rejected' });
    const { id: two } = await coffeeFixture({ roaster, name: 'Finca Alta', status: 'rejected' });
    for (const q of ['quok', 'Quokkifico', 'kkif']) {
      const body = await json<{ items: { id: string }[]; total?: number }>(await h.call('GET', `/v1/admin/coffees?status=rejected&q=${encodeURIComponent(q)}`), 200);
      expect(body.items.map((item) => item.id), q).toEqual(expect.arrayContaining([one, two]));
      expect(body.total, q).toBe(2);
    }
  });

  it('says how many coffees there are in all on the first page only', async () => {
    const roaster = await roasterFixture();
    await coffeeFixture({ roaster, name: 'Total One', status: 'rejected' });
    await coffeeFixture({ roaster, name: 'Total Two', status: 'rejected' });
    await coffeeFixture({ roaster, name: 'Other Bean', status: 'rejected' });
    const all = await json<{ total?: number; items: unknown[]; cursor: string | null }>(await h.call('GET', '/v1/admin/coffees?status=rejected'), 200);
    expect(all.total).toBe(all.items.length);
    expect(all.total).toBeGreaterThanOrEqual(3);
    const found = await json<{ total?: number }>(await h.call('GET', '/v1/admin/coffees?status=rejected&q=total'), 200);
    expect(found.total).toBe(2);
    const none = await json<{ total?: number }>(await h.call('GET', '/v1/admin/coffees?status=rejected&q=zzzz'), 200);
    expect(none.total).toBe(0);
    const next = await json<{ total?: number }>(await h.call('GET', `/v1/admin/coffees?status=rejected&limit=1&cursor=${String(all.cursor)}`), 200);
    expect(next.total).toBeUndefined();
  });

  it('finds a coffee when "café de", the weight or the form is typed (block 22)', async () => {
    const roaster = await roasterFixture();
    const { id } = await coffeeFixture({ roaster, name: 'quillabamba lavado', status: 'rejected' });
    for (const q of ['Café de Quillabamba', 'quillabamba 250g', 'Quillabamba lavado en grano', 'coffee from quilla']) {
      const body = await json<{ items: { id: string }[]; cursor: string | null }>(await h.call('GET', `/v1/admin/coffees?status=rejected&q=${encodeURIComponent(q)}`), 200);
      expect(body.items.map((item) => item.id), q).toContain(id);
    }
  });

  it('finds a coffee when its roaster is typed before or after the name, only among that roaster', async () => {
    const roaster = await roasterFixture({ name: 'Yuzu Roasters' });
    const other = await roasterFixture({ name: 'Other Place' });
    const { id } = await coffeeFixture({ roaster, name: 'sidra natural', status: 'rejected' });
    const { id: elsewhere } = await coffeeFixture({ roaster: other, name: 'sidra honey', status: 'rejected' });
    const search = async (q: string) =>
      (await json<{ items: { id: string }[] }>(await h.call('GET', `/v1/admin/coffees?status=rejected&q=${encodeURIComponent(q)}`), 200)).items.map((item) => item.id);
    expect(await search('Yuzu Sidra')).toEqual([id]);
    expect(await search('sidra natural yuzu roasters')).toEqual([id]);
    expect(await search('Yuzu')).toEqual([id]);
    // What the name alone finds is found as before, from every roaster.
    expect(await search('sidra')).toEqual(expect.arrayContaining([id, elsewhere]));
    expect(await search('Nobody Sidra')).toEqual([]);
  });

  it('pages a search that needed the roaster, keeping the same way of searching', async () => {
    const roaster = await roasterFixture({ name: 'Paging Tostadores' });
    const a = await coffeeFixture({ roaster, name: 'pagetest one', status: 'deleted' });
    const b = await coffeeFixture({ roaster, name: 'pagetest two', status: 'deleted' });
    const page1 = await json<{ items: { id: string }[]; cursor: string; more: boolean }>(await h.call('GET', '/v1/admin/coffees?status=deleted&sort=az&limit=1&q=paging%20pagetest'), 200);
    expect(page1.cursor.startsWith('az:2:')).toBe(true);
    const page2 = await json<{ items: { id: string }[] }>(await h.call('GET', `/v1/admin/coffees?status=deleted&sort=az&limit=1&q=paging%20pagetest&cursor=${encodeURIComponent(page1.cursor)}`), 200);
    expect([page1.items[0]?.id, page2.items[0]?.id]).toEqual([a.id, b.id]);
    const dropped = await json<{ cursor: string }>(await h.call('GET', '/v1/admin/coffees?status=deleted&sort=az&limit=1&q=cafe%20de%20pagetest'), 200);
    expect(dropped.cursor.startsWith('az:1:')).toBe(true);
    expect((await h.call('GET', '/v1/admin/coffees?status=deleted&sort=az&q=pagetest&cursor=az:1:nobar')).status).toBe(400);
  });

  it("lists one roaster's coffees in a state A to Z, paged, and no other roaster's", async () => {
    const roaster = await roasterFixture({ name: 'Ownlist Roasters' });
    const other = await roasterFixture({ name: 'Someone Else' });
    const b = await coffeeFixture({ roaster, name: 'ownlist bravo', status: 'rejected' });
    const a = await coffeeFixture({ roaster, name: 'ownlist alfa', status: 'rejected' });
    await coffeeFixture({ roaster, name: 'ownlist charlie', status: 'deleted' });
    await coffeeFixture({ roaster: other, name: 'ownlist delta', status: 'rejected' });
    const url = `/v1/admin/coffees?status=rejected&limit=1&sort=az&roaster=${roaster}`;
    const page1 = await json<{ items: { id: string }[]; cursor: string; more: boolean }>(await h.call('GET', url), 200);
    expect(page1.items.map((item) => item.id)).toEqual([a.id]);
    expect(page1.more).toBe(true);
    const page2 = await json<{ items: { id: string }[]; more: boolean }>(await h.call('GET', `${url}&cursor=${encodeURIComponent(page1.cursor)}`), 200);
    expect(page2.items.map((item) => item.id)).toEqual([b.id]);
    expect((await h.call('GET', '/v1/admin/coffees?status=rejected&roaster=nope')).status).toBe(400);
  });

  it('lists a state newest added first, paged', async () => {
    const first = await coffeeFixture({ status: 'deleted' });
    const second = await coffeeFixture({ status: 'deleted' });
    const page1 = await json<{ items: { id: string }[]; cursor: string; more: boolean }>(await h.call('GET', '/v1/admin/coffees?status=deleted&limit=1'), 200);
    expect(page1.items[0]?.id).toBe(second.id);
    const page2 = await json<{ items: { id: string }[] }>(await h.call('GET', `/v1/admin/coffees?status=deleted&limit=1&cursor=${page1.cursor}`), 200);
    expect(page2.items[0]?.id).toBe(first.id);
  });

  /** Every id a list gives, following its cursor two at a time. */
  async function walk(query: string): Promise<{ ids: string[]; total: number | undefined }> {
    const ids: string[] = [];
    let cursor = '';
    let total: number | undefined;
    for (let page = 0; page < 20; page++) {
      const body = await json<{ items: { id: string }[]; cursor: string; more: boolean; total?: number }>(
        await h.call('GET', `/v1/admin/coffees?${query}&limit=2${cursor === '' ? '' : `&cursor=${encodeURIComponent(cursor)}`}`),
        200,
      );
      if (page === 0) total = body.total;
      ids.push(...body.items.map((item) => item.id));
      if (!body.more) break;
      cursor = body.cursor;
    }
    return { ids, total };
  }

  /** Three coffees of one roaster, added in the order b, c, a; each differs in one thing per filter. */
  async function filterFixtures() {
    const roaster = await roasterFixture({ name: 'Zumbador Roasters' });
    const b = await coffeeFixture({ roaster, name: 'filt bravo', status: 'approved', process: 'washed' });
    const c = await coffeeFixture({ roaster, name: 'filt charlie', status: 'approved', discontinued: true });
    const a = await coffeeFixture({ roaster, name: 'filt alfa', status: 'approved' });
    await sql("UPDATE coffee_origins SET country_code = 'KE' WHERE coffee_id = ?", b.id);
    await sql("UPDATE coffees SET roast_level = 'dark' WHERE id = ?", b.id);
    await sql('UPDATE coffees SET has_front_photo = 1 WHERE id = ?', c.id);
    await sql('UPDATE coffees SET is_decaf = 1 WHERE id = ?', a.id);
    return { roaster, a: a.id, b: b.id, c: c.id };
  }

  it('narrows by each filter, alone and together, and counts what is left', async () => {
    const { roaster, a, b, c } = await filterFixtures();
    const cases: [string, string[]][] = [
      ['country=KE', [b]],
      ['process=washed', [b]],
      ['process=natural', [a, c]],
      ['roast=dark', [b]],
      ['photo=1', [c]],
      ['photo=0', [a, b]],
      ['discontinued=1', [c]],
      ['discontinued=0', [a, b]],
      ['decaf=1', [a]],
      ['decaf=0', [c, b]],
      ['country=ET&photo=0', [a]],
      ['country=KE&process=natural', []],
    ];
    for (const [filter, expected] of cases) {
      const found = await walk(`status=approved&roaster=${roaster}&${filter}`);
      expect([...found.ids].sort(), filter).toEqual([...expected].sort());
      expect(found.total, filter).toBe(expected.length);
    }
    // And by who sent them, with other filters too.
    const author = (await row<{ created_by: string }>('SELECT created_by FROM coffees WHERE id = ?', b))?.created_by;
    await sql('UPDATE coffees SET created_by = ? WHERE id = ?', author, c);
    await coffeeFixture({ name: 'filt delta', status: 'approved', author: author! });
    expect(await walk(`status=approved&roaster=${roaster}&author=${author}`)).toEqual({ ids: [c, b], total: 2 });
    expect(await walk(`status=approved&author=${author}&photo=1`)).toEqual({ ids: [c], total: 1 });
    expect((await walk(`status=approved&author=${author}`)).total).toBe(3);
    expect(await walk(`status=pending&author=${author}`)).toEqual({ ids: [], total: 0 });
    // The same filters with a search, and with the roaster typed (the third way of searching).
    expect(await walk('status=approved&q=filt&country=KE')).toEqual({ ids: [b], total: 1 });
    expect(await walk('status=approved&q=zumbador%20filt&photo=1')).toEqual({ ids: [c], total: 1 });
    // A typed roaster that is not the filtered one finds nothing.
    expect(await walk(`status=approved&q=zumbador%20filt&roaster=${await roasterFixture()}`)).toEqual({ ids: [], total: 0 });
  });

  it('orders by date added or by name, both ways, across pages', async () => {
    const { roaster, a, b, c } = await filterFixtures();
    const orders: [string, string[]][] = [
      ['', [a, c, b]],
      ['&sort=added_new', [a, c, b]],
      ['&sort=added_old', [b, c, a]],
      ['&sort=az', [a, b, c]],
      ['&sort=za', [c, b, a]],
    ];
    for (const [sort, expected] of orders) {
      expect(await walk(`status=approved&roaster=${roaster}${sort}`), sort).toEqual({ ids: expected, total: 3 });
    }
    const body = await json<{ items: { createdAt: number }[] }>(await h.call('GET', `/v1/admin/coffees?status=approved&roaster=${roaster}`), 200);
    expect(body.items[0]?.createdAt).toBeGreaterThan(body.items[1]?.createdAt ?? Infinity);
  });

  it('refuses the cursor of another order', async () => {
    const { roaster } = await filterFixtures();
    const url = `/v1/admin/coffees?status=approved&limit=1&roaster=${roaster}`;
    const { cursor } = await json<{ cursor: string }>(await h.call('GET', `${url}&sort=az`), 200);
    expect((await h.call('GET', `${url}&sort=za&cursor=${encodeURIComponent(cursor)}`)).status).toBe(400);
  });

  it.each(['status=nope', '', 'status=pending&extra=1', 'status=pending&status=approved', 'status=pending&process=foo', 'status=pending&sort=old', 'status=pending&country=et', 'status=pending&photo=yes', 'status=pending&author=a%20b'])('refuses ?%s', async (query) => {
    expect((await h.call('GET', `/v1/admin/coffees?${query}`)).status).toBe(400);
  });
});

describe('GET /v1/admin/coffees/{id}', () => {
  it('gives the whole card and recomputes similar coffees', async () => {
    const roaster = await roasterFixture();
    const one = await coffeeFixture({ roaster, name: 'guji natural lot 7', barcode: '4006381333931' });
    const twin = await coffeeFixture({ roaster, name: 'guji natural lot 8', status: 'approved' });
    await coffeeFixture({ roaster, name: 'something else entirely', process: 'washed', status: 'approved' });
    const body = await json<{ coffee: { id: string; hasFrontPhoto: boolean }; origins: unknown[]; packages: unknown[]; barcodes: string[]; roaster: { id: string }; similar: { id: string; reason: string }[] }>(
      await h.call('GET', `/v1/admin/coffees/${one.id}`),
      200,
    );
    expect(body.coffee.id).toBe(one.id);
    expect(body.coffee.hasFrontPhoto).toBe(false);
    expect(body.origins).toHaveLength(1);
    expect(body.packages).toHaveLength(1);
    expect(body.barcodes).toEqual(['4006381333931']);
    expect(body.roaster.id).toBe(roaster);
    expect(body.similar.map((s) => s.id)).toContain(twin.id);
    expect(body.similar.map((s) => s.id)).not.toContain(one.id);
  });

  it('gives its open reports, oldest first, with who sent them', async () => {
    const coffee = await coffeeFixture({ status: 'approved', author: 'reporter-1' });
    const report = (n: number, by: string | null, at: number, status: string) =>
      sql(
        "INSERT INTO reports (id, coffee_id, reason, text, created_by, created_at, status) VALUES (?, ?, 'wrongData', ?, ?, ?, ?)",
        `0199eeee-0000-7000-8000-00000000010${n}`, coffee.id, n === 1 ? 'Bad origin' : null, by, at, status,
      );
    await report(2, null, 20, 'open');
    await report(1, 'reporter-1', 10, 'open');
    await report(3, null, 5, 'resolved');
    const { reports } = await json<{ reports: unknown[] }>(await h.call('GET', `/v1/admin/coffees/${coffee.id}`), 200);
    expect(reports).toEqual([
      { id: '0199eeee-0000-7000-8000-000000000101', reason: 'wrongData', text: 'Bad origin', createdAt: 10, createdBy: 'reporter-1' },
      { id: '0199eeee-0000-7000-8000-000000000102', reason: 'wrongData', text: null, createdAt: 20, createdBy: null },
    ]);
  });

  it('404 for an unknown or malformed id', async () => {
    expect((await h.call('GET', '/v1/admin/coffees/0199ffff-0000-7000-8000-000000000000')).status).toBe(404);
    expect((await h.call('GET', "/v1/admin/coffees/1' OR '1'='1")).status).toBe(404);
  });
});

describe('not duplicates', () => {
  const pairs = async () => (await json<{ pairs: { first: string; second: string }[] }>(await h.call('GET', '/v1/admin/not-duplicates'), 200)).pairs;
  const mark = (first: string, second: string) => h.call('POST', '/v1/admin/not-duplicates', { json: { first, second } });

  it('saves the pair ordered, once, with its audit row', async () => {
    const roaster = await roasterFixture();
    const one = await coffeeFixture({ roaster, name: 'Naranja Lavado' });
    const two = await coffeeFixture({ roaster, name: 'Naranja Natural' });
    const [first, second] = [one.id, two.id].sort() as [string, string];
    await json(await mark(second, first), 200);
    await json(await mark(first, second), 200);
    expect((await pairs()).filter((p) => p.first === first)).toEqual([{ first, second }]);
    expect((await auditsFor(first)).map((a) => a.action)).toContain('coffee_not_duplicate');
  });

  it('takes it back in any order, as many times as asked', async () => {
    const roaster = await roasterFixture();
    const [first, second] = [(await coffeeFixture({ roaster })).id, (await coffeeFixture({ roaster })).id].sort() as [string, string];
    await json(await mark(first, second), 200);
    for (let n = 0; n < 2; n++) {
      expect(await json(await h.call('DELETE', '/v1/admin/not-duplicates', { json: { first: second, second: first } }), 200)).toEqual({ first, second });
      expect((await pairs()).filter((p) => p.first === first)).toEqual([]);
    }
    expect((await auditsFor(first)).map((a) => a.action)).toContain('coffee_not_duplicate_undo');
  });

  it('refuses one coffee twice and a coffee that does not exist', async () => {
    const one = await coffeeFixture();
    await json(await mark(one.id, one.id), 400);
    await json(await mark(one.id, '0199ffff-0000-7000-8000-00000000f00d'), 404);
  });

  it('takes the other one out of the similar coffees, and goes with a deleted row', async () => {
    const roaster = await roasterFixture();
    const one = await coffeeFixture({ roaster, name: 'Bourbon Naranja Lavado' });
    const two = await coffeeFixture({ roaster, name: 'Bourbon Naranja Natural' });
    const similar = async () => (await json<{ similar: { id: string }[] }>(await h.call('GET', `/v1/admin/coffees/${one.id}`), 200)).similar.map((s) => s.id);
    expect(await similar()).toContain(two.id);
    await json(await mark(one.id, two.id), 200);
    expect(await similar()).not.toContain(two.id);
    await sql('DELETE FROM coffees WHERE id = ?', two.id);
    expect((await pairs()).some((p) => p.first === two.id || p.second === two.id)).toBe(false);
  });
});

describe('coffees gone but still published', () => {
  const left = async () => json<{ gone: string[]; goneRoasters: string[] }>(await h.call('GET', '/v1/admin/not-duplicates'), 200);

  it('lists those merged or deleted since the last publication, and the deleted roasters', async () => {
    const before = await coffeeFixture({ status: 'approved' });
    await json(await h.call('POST', `/v1/admin/coffees/${before.id}/delete`, { ifMatch: before.updatedAt }), 200);
    h.clock.now += 1000;
    await sql(
      "INSERT INTO meta (key, value, updated_at) VALUES ('last_publish_at', ?1, 1) ON CONFLICT (key) DO UPDATE SET value = ?1",
      String(h.clock.now),
    );
    const [merged, into, deleted] = [await coffeeFixture({ status: 'approved' }), await coffeeFixture({ status: 'approved' }), await coffeeFixture({ status: 'approved' })];
    await json(await h.call('POST', `/v1/admin/coffees/${merged.id}/merge`, { ifMatch: merged.updatedAt, json: { into: into.id, intoUpdatedAt: into.updatedAt } }), 200);
    await json(await h.call('POST', `/v1/admin/coffees/${deleted.id}/delete`, { ifMatch: deleted.updatedAt }), 200);
    const roaster = await roasterFixture();
    const at = (await row<{ updated_at: number }>('SELECT updated_at FROM roasters WHERE id = ?', roaster))!.updated_at;
    await json(await h.call('POST', `/v1/admin/roasters/${roaster}/delete`, { ifMatch: at }), 200);

    const { gone, goneRoasters } = await left();
    expect(gone.sort()).toEqual([merged.id, deleted.id].sort());
    expect(goneRoasters).toEqual([roaster]);
    await json(await h.call('POST', `/v1/admin/coffees/${deleted.id}/erase`, { ifMatch: h.clock.now }), 200);
    expect((await left()).gone.sort()).toEqual([merged.id, deleted.id].sort());
    await sql("DELETE FROM meta WHERE key = 'last_publish_at'");
  });
});

describe('a pending roaster that gets an approved coffee', () => {
  const statusOf = async (roaster: string) => (await row<{ status: string }>('SELECT status FROM roasters WHERE id = ?', roaster))?.status;
  const pendingRoaster = () => roasterFixture({ status: 'pending' });

  it.each(['/v1/admin/coffees', '/v1/admin/import'])('is approved by POST %s', async (path) => {
    const roaster = await pendingRoaster();
    await json(await h.call('POST', path, { json: coffeeBody({ roaster: { id: roaster } }) }), 201);
    expect(await statusOf(roaster)).toBe('approved');
  });

  it('is approved by editing an approved coffee, not a pending one', async () => {
    for (const [status, expected] of [['approved', 'approved'], ['pending', 'pending']] as const) {
      const roaster = await pendingRoaster();
      const coffee = await coffeeFixture({ status });
      const body = coffeeBody({ id: coffee.id, roaster: { id: roaster } });
      await json(await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: body, ifMatch: coffee.updatedAt }), 200);
      expect(await statusOf(roaster)).toBe(expected);
    }
  });

  it('is approved by moving several coffees when one is approved', async () => {
    for (const [status, expected] of [['approved', 'approved'], ['pending', 'pending']] as const) {
      const roaster = await pendingRoaster();
      const ids = [(await coffeeFixture()).id, (await coffeeFixture({ status })).id];
      await json(await h.call('POST', '/v1/admin/coffees/batch-edit', { json: { ids, roaster } }), 200);
      expect(await statusOf(roaster)).toBe(expected);
    }
  });

  it('is approved by a merge that moves the coffee that stays', async () => {
    const roaster = await pendingRoaster();
    const source = await coffeeFixture({ roaster, barcode: ean(22) });
    const target = await coffeeFixture({ status: 'approved' });
    const coffee = coffeeBody({ id: target.id, roaster: { id: roaster }, packages: [{ form: 'wholeBean', barcode: ean(22) }] });
    await json(await h.call('POST', `/v1/admin/coffees/${source.id}/merge`, { ifMatch: source.updatedAt, json: { into: target.id, intoUpdatedAt: target.updatedAt, coffee } }), 200);
    expect(await statusOf(roaster)).toBe('approved');
  });
});

describe('POST /v1/admin/coffees', () => {
  it('creates an approved coffee with a new approved roaster, audit and event, and is idempotent', async () => {
    const before = await stat('coffees.approved');
    const body = coffeeBody({ roaster: { name: 'Brand New Roasters' }, packages: [{ weightG: 250, form: 'wholeBean', barcode: ean(0) }] });
    const created = await json<{ id: string; status: string }>(await h.call('POST', '/v1/admin/coffees', { json: body }), 201);
    expect(created.status).toBe('approved');
    const coffee = await row<{ status: string; created_via: string; created_by: string | null; reviewed_by: string; roaster_id: string }>(
      'SELECT status, created_via, created_by, reviewed_by, roaster_id FROM coffees WHERE id = ?',
      body.id,
    );
    expect(coffee).toMatchObject({ status: 'approved', created_via: 'admin', created_by: null, reviewed_by: ADMIN });
    expect(await row('SELECT status, coffee_count FROM roasters WHERE id = ?', coffee?.roaster_id)).toEqual({ status: 'approved', coffee_count: 1 });
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(0))).toEqual({ coffee_id: body.id });
    expect(await auditsFor(String(body.id))).toEqual([{ action: 'coffee_create', admin_uid: ADMIN }]);
    expect(await row('SELECT type FROM events WHERE coffee_id = ?', body.id)).toEqual({ type: 'coffee_created' });
    expect(await stat('coffees.approved')).toBe(before + 1);
    expect(await row("SELECT value FROM meta WHERE key = 'last_change_at'")).toEqual({ value: String(h.clock.now) });

    expect((await h.call('POST', '/v1/admin/coffees', { json: body })).status).toBe(200);
    expect(await stat('coffees.approved')).toBe(before + 1);
  });

  it('409 for a taken barcode, a twin, or an id of a user coffee', async () => {
    const roaster = await roasterFixture({ name: 'Twin Roasters' });
    const user = await coffeeFixture({ roaster, barcode: ean(1), name: 'twin coffee', status: 'approved' });
    const taken = await h.call('POST', '/v1/admin/coffees', {
      json: coffeeBody({ packages: [{ form: 'wholeBean', barcode: ean(1) }] }),
    });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ error: 'duplicate', existing: { id: user.id } });
    // The same name key as an existing active coffee of the same roaster.
    const key = coffeeNameKey('Sidamo Bright', 'Twin Roasters');
    await sql('UPDATE coffees SET name_key = ?, dedupe_key = ? WHERE id = ?', key, `${roaster}|${key}`, user.id);
    const twin = await h.call('POST', '/v1/admin/coffees', { json: coffeeBody({ roaster: { id: roaster }, name: 'Sidamo Bright' }) });
    expect(twin.status).toBe(409);
    expect((await h.call('POST', '/v1/admin/coffees', { json: coffeeBody({ id: user.id }) })).status).toBe(409);
  });

  it.each([
    ['an unknown field', { status: 'approved' }],
    ['no name', { name: '' }],
    ['an unknown roaster id', { roaster: { id: '0199ffff-0000-7000-8000-00000000abcd' } }],
  ])('400 for %s', async (_name, change) => {
    expect((await h.call('POST', '/v1/admin/coffees', { json: coffeeBody(change) })).status).toBe(400);
  });
});

describe('PUT /v1/admin/coffees/{id}', () => {
  it('replaces every field and part with If-Match, and audits the before', async () => {
    const coffee = await coffeeFixture({ status: 'approved', barcode: ean(2) });
    const body = coffeeBody({
      id: coffee.id,
      name: 'Edited name',
      roaster: { id: coffee.roaster },
      origins: [{ countryCode: 'CO' }, { countryCode: 'BR' }],
      packages: [{ form: 'ground', barcode: ean(3) }],
    });
    const res = await json<{ updatedAt: number }>(await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: body, ifMatch: coffee.updatedAt }), 200);
    expect(res.updatedAt).toBe(h.clock.now);
    expect(await row('SELECT name, updated_at FROM coffees WHERE id = ?', coffee.id)).toEqual({ name: 'Edited name', updated_at: h.clock.now });
    expect(await rows('SELECT country_code FROM coffee_origins WHERE coffee_id = ? ORDER BY position', coffee.id)).toEqual([{ country_code: 'CO' }, { country_code: 'BR' }]);
    expect(await rows('SELECT barcode FROM barcodes WHERE coffee_id = ?', coffee.id)).toEqual([{ barcode: ean(3) }]);
    const audit = await row<{ before: string }>("SELECT before FROM audit_log WHERE coffee_id = ? AND action = 'coffee_edit'", coffee.id);
    // The same shape as what was sent, so the two compare field by field.
    expect(JSON.parse(String(audit?.before))).toMatchObject({ id: coffee.id, roaster: { id: coffee.roaster }, origins: expect.any(Array) as unknown, packages: [{ barcode: ean(2) }] });
    expect(JSON.parse(String(audit?.before))).not.toHaveProperty('status');
  });

  it('clears what the automatic filter found, as the admin has looked at it', async () => {
    const coffee = await coffeeFixture({ status: 'pending' });
    await sql('UPDATE coffees SET offensive_words = ? WHERE id = ?', '["mierda"]', coffee.id);
    const body = coffeeBody({ id: coffee.id, name: 'Edited name', roaster: { id: coffee.roaster } });
    await json(await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: body, ifMatch: coffee.updatedAt }), 200);
    expect(await row('SELECT offensive_words FROM coffees WHERE id = ?', coffee.id)).toEqual({ offensive_words: null });
  });

  it('audits an edit that changes nothing with a before equal to the after, field by field', async () => {
    const full = {
      description: 'Floral', productUrl: 'https://example.com/c', edition: '1', limitedEdition: true, roastLevel: 'light', bestFor: ['filter'],
      species: 'arabica', isSpecialty: true, scaScore: 87.5, roasterNotes: ['Peach'], importer: 'Imp',
      origins: [{ countryCode: 'ET', region: 'Guji', altitudeMin: 1900, altitudeMax: 2100, varieties: ['Heirloom'], process: 'washed' }],
      packages: [{ weightG: 250, form: 'wholeBean', barcode: ean(77) }],
    };
    const body = coffeeBody(full);
    const made = await json<{ updatedAt: number }>(await h.call('POST', '/v1/admin/coffees', { json: body }), 201);
    h.clock.now += 1;
    await json(await h.call('PUT', `/v1/admin/coffees/${String(body.id)}`, { json: body, ifMatch: made.updatedAt }), 200);
    const audit = await row<{ before: string; after: string }>("SELECT before, after FROM audit_log WHERE coffee_id = ? AND action = 'coffee_edit'", String(body.id));
    const { roaster: was, ...before } = JSON.parse(String(audit?.before)) as Record<string, unknown>;
    const { roaster: sent, dismissedDuplicates, ...after } = JSON.parse(String(audit?.after)) as Record<string, unknown>;
    expect(before).toEqual(after);
    expect([was, sent, dismissedDuplicates]).toBeTruthy();
  });

  it('needs If-Match (428) and refuses a stale one (409, nothing changes)', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const body = coffeeBody({ id: coffee.id, name: 'Nope', roaster: { id: coffee.roaster } });
    expect((await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: body })).status).toBe(428);
    const stale = await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: body, ifMatch: coffee.updatedAt - 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'conflict', updatedAt: coffee.updatedAt });
    expect(await row('SELECT name FROM coffees WHERE id = ?', coffee.id)).not.toEqual({ name: 'Nope' });
  });

  it('two edits of the same version: the second one loses, and nothing of it is written', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const edit = (name: string) => h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: coffeeBody({ id: coffee.id, name, roaster: { id: coffee.roaster } }), ifMatch: coffee.updatedAt });
    expect((await edit('First')).status).toBe(200);
    h.clock.now += 1;
    expect((await edit('Second')).status).toBe(409);
    expect(await row('SELECT name FROM coffees WHERE id = ?', coffee.id)).toEqual({ name: 'First' });
    expect((await auditsFor(coffee.id)).filter((a) => a.action === 'coffee_edit')).toHaveLength(1);
  });

  it('refuses a body for another id and a merged coffee', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    expect((await h.call('PUT', `/v1/admin/coffees/${coffee.id}`, { json: coffeeBody(), ifMatch: coffee.updatedAt })).status).toBe(400);
  });
});

describe('state changes', () => {
  it('approve: approves its pending roaster, moves the counters, audits and tells the author', async () => {
    const roaster = await roasterFixture({ status: 'pending' });
    const coffee = await coffeeFixture({ roaster, author: 'approve-author' });
    const [pending, approved] = [await stat('coffees.pending'), await stat('coffees.approved')];
    await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/approve`, { ifMatch: coffee.updatedAt }), 200);
    expect(await row('SELECT status, reviewed_by FROM coffees WHERE id = ?', coffee.id)).toEqual({ status: 'approved', reviewed_by: ADMIN });
    expect(await row('SELECT status FROM roasters WHERE id = ?', roaster)).toEqual({ status: 'approved' });
    expect(await row("SELECT pending_count, approved_count FROM users WHERE uid = 'approve-author'")).toEqual({ pending_count: 0, approved_count: 1 });
    expect(await stat('coffees.pending')).toBe(Math.max(pending - 1, 0));
    expect(await stat('coffees.approved')).toBe(approved + 1);
    expect(await row('SELECT type, uid FROM events WHERE coffee_id = ?', coffee.id)).toEqual({ type: 'coffee_approved', uid: 'approve-author' });
    expect(await auditsFor(coffee.id)).toEqual([{ action: 'coffee_approve', admin_uid: ADMIN }]);
  });

  it('reject frees the barcodes', async () => {
    const coffee = await coffeeFixture({ barcode: ean(4) });
    await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/reject`, { ifMatch: coffee.updatedAt }), 200);
    expect(await row('SELECT barcode FROM barcodes WHERE barcode = ?', ean(4))).toBeNull();
  });

  it('reject keeps the reason and the note until the coffee is restored', async () => {
    const coffee = await coffeeFixture();
    const url = `/v1/admin/coffees/${coffee.id}/reject`;
    await json(await h.call('POST', url, { ifMatch: coffee.updatedAt, json: { reason: 'other' } }), 400);
    await json(await h.call('POST', url, { ifMatch: coffee.updatedAt, json: { reason: 'nope' } }), 400);
    await json(await h.call('POST', url, { ifMatch: coffee.updatedAt, json: { reason: 'duplicate', note: '  Same bag  ' } }), 200);
    const kept = () => row('SELECT reject_reason, reject_note, updated_at FROM coffees WHERE id = ?', coffee.id);
    expect(await kept()).toMatchObject({ reject_reason: 'duplicate', reject_note: 'Same bag' });
    const audit = await row<{ after: string }>("SELECT after FROM audit_log WHERE coffee_id = ? AND action = 'coffee_reject'", coffee.id);
    expect(JSON.parse(String(audit?.after))).toEqual({ status: 'rejected', reason: 'duplicate', note: 'Same bag' });
    const card = await json<{ coffee: { rejectReason: string; rejectNote: string } }>(await h.call('GET', `/v1/admin/coffees/${coffee.id}`), 200);
    expect(card.coffee).toMatchObject({ rejectReason: 'duplicate', rejectNote: 'Same bag' });
    const at = (await kept()) as { updated_at: number };
    h.clock.now += 1;
    await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/restore`, { ifMatch: at.updated_at }), 200);
    expect(await kept()).toMatchObject({ reject_reason: null, reject_note: null });
  });

  it('restore puts a rejected coffee back with its codes, unless someone took them', async () => {
    const coffee = await coffeeFixture({ barcode: ean(5) });
    await h.call('POST', `/v1/admin/coffees/${coffee.id}/reject`, { ifMatch: coffee.updatedAt });
    const after = (await row<{ updated_at: number }>('SELECT updated_at FROM coffees WHERE id = ?', coffee.id))?.updated_at as number;
    h.clock.now += 1;
    const body = await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/restore`, { ifMatch: after }), 200);
    expect(body).toMatchObject({ status: 'approved', barcodesTaken: [] });
    expect(await row('SELECT status FROM coffees WHERE id = ?', coffee.id)).toEqual({ status: 'approved' });
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(5))).toEqual({ coffee_id: coffee.id });
  });

  it('restore leaves a code with the coffee that took it, and says so', async () => {
    const coffee = await coffeeFixture({ barcode: ean(9) });
    await h.call('POST', `/v1/admin/coffees/${coffee.id}/reject`, { ifMatch: coffee.updatedAt });
    const other = await coffeeFixture({ status: 'approved', barcode: ean(9) });
    const after = (await row<{ updated_at: number }>('SELECT updated_at FROM coffees WHERE id = ?', coffee.id))?.updated_at as number;
    h.clock.now += 1;
    const body = await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/restore`, { ifMatch: after }), 200);
    expect(body).toMatchObject({ status: 'approved', barcodesTaken: [ean(9)] });
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(9))).toEqual({ coffee_id: other.id });
    expect(h.lastLog().queries).toBeLessThanOrEqual(13);
  });

  it('only from the right state (409), and 404 for an unknown coffee', async () => {
    const approved = await coffeeFixture({ status: 'approved' });
    const res = await h.call('POST', `/v1/admin/coffees/${approved.id}/approve`, { ifMatch: approved.updatedAt });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'wrong_status' });
    expect((await h.call('POST', '/v1/admin/coffees/0199ffff-0000-7000-8000-00000000dead/approve', { ifMatch: 1 })).status).toBe(404);
    expect((await h.call('POST', `/v1/admin/coffees/${approved.id}/delete`)).status).toBe(428);
  });

  it('delete frees the barcodes, one or several, and they can be used again', async () => {
    const one = await coffeeFixture({ status: 'approved', barcode: ean(20) });
    const two = await coffeeFixture({ status: 'approved', barcode: ean(21) });
    await json(await h.call('POST', `/v1/admin/coffees/${one.id}/delete`, { ifMatch: one.updatedAt }), 200);
    expect(h.lastLog().queries).toBeLessThanOrEqual(10);
    await json(await h.call('POST', '/v1/admin/coffees/delete-batch', { json: { ids: [two.id] } }), 200);
    expect(await rows('SELECT barcode FROM barcodes WHERE coffee_id IN (?, ?)', one.id, two.id)).toEqual([]);

    // Editing a deleted one does not take its code.
    const edit = { ...coffeeBody({ id: one.id, roaster: { id: one.roaster }, packages: [{ form: 'wholeBean', barcode: ean(20) }] }) };
    const edited = await json<{ updatedAt: number }>(await h.call('PUT', `/v1/admin/coffees/${one.id}`, { json: edit, ifMatch: h.clock.now }), 200);
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(20))).toBeNull();

    // Another coffee takes the code of the second one; the first one gets its own back.
    const again = coffeeBody({ packages: [{ form: 'wholeBean', barcode: ean(21) }] });
    await json(await h.call('POST', '/v1/admin/coffees', { json: again }), 201);
    const at = h.clock.now;
    h.clock.now += 1;
    expect(await json(await h.call('POST', `/v1/admin/coffees/${one.id}/restore`, { ifMatch: edited.updatedAt }), 200)).toMatchObject({ barcodesTaken: [] });
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(20))).toEqual({ coffee_id: one.id });
    expect(await json(await h.call('POST', `/v1/admin/coffees/${two.id}/restore`, { ifMatch: at }), 200)).toMatchObject({ barcodesTaken: [ean(21)] });
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(21))).toEqual({ coffee_id: again.id });
  });

  it('delete of a pending coffee frees a place of its author', async () => {
    const coffee = await coffeeFixture({ author: 'delete-author' });
    await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/delete`, { ifMatch: coffee.updatedAt }), 200);
    expect(await row("SELECT pending_count FROM users WHERE uid = 'delete-author'")).toEqual({ pending_count: 0 });
    expect(await row('SELECT status FROM coffees WHERE id = ?', coffee.id)).toEqual({ status: 'deleted' });
  });
});

describe('POST /v1/admin/coffees/approve-batch', () => {
  it('approves all, counting each author once per coffee', async () => {
    const roaster = await roasterFixture({ status: 'pending' });
    const items = [await coffeeFixture({ roaster, author: 'batch-a' }), await coffeeFixture({ roaster, author: 'batch-a' }), await coffeeFixture({ author: 'batch-b' })];
    await json(await h.call('POST', '/v1/admin/coffees/approve-batch', { json: { ids: items.map((i) => i.id) } }), 200);
    expect(await rows("SELECT DISTINCT status FROM coffees WHERE id IN (?, ?, ?)", ...items.map((i) => i.id))).toEqual([{ status: 'approved' }]);
    expect(await row("SELECT pending_count, approved_count FROM users WHERE uid = 'batch-a'")).toEqual({ pending_count: 0, approved_count: 2 });
    expect(await row('SELECT count(*) AS n FROM audit_log WHERE coffee_id IN (?, ?, ?)', ...items.map((i) => i.id))).toEqual({ n: 3 });
    expect(h.lastLog().queries).toBeLessThanOrEqual(10);
  });

  it('all or nothing: one not pending stops every one', async () => {
    const a = await coffeeFixture();
    const b = await coffeeFixture({ status: 'approved' });
    const res = await h.call('POST', '/v1/admin/coffees/approve-batch', { json: { ids: [a.id, b.id] } });
    expect(res.status).toBe(409);
    expect(await row('SELECT status FROM coffees WHERE id = ?', a.id)).toEqual({ status: 'pending' });
  });

  it.each([[{ ids: [] }], [{ ids: ['x'] }], [{ ids: Array.from({ length: 51 }, () => '0199ffff-0000-7000-8000-00000000dead') }]])('400 for %j', async (body) => {
    expect((await h.call('POST', '/v1/admin/coffees/approve-batch', { json: body })).status).toBe(400);
  });
});

describe('POST /v1/admin/coffees/batch-edit and delete-batch (block A5)', () => {
  const edit = (body: unknown) => h.call('POST', '/v1/admin/coffees/batch-edit', { json: body });
  const coffeeRow = (id: string) => row<Record<string, unknown>>('SELECT roaster_id, name_key, dedupe_key, discontinued, status, updated_at FROM coffees WHERE id = ?', id);
  const count = async (id: string) => (await row<{ coffee_count: number }>('SELECT coffee_count FROM roasters WHERE id = ?', id))?.coffee_count;

  it('marks coffees as discontinued and back, with an audit row each', async () => {
    const [a, b] = [await coffeeFixture({ status: 'approved' }), await coffeeFixture({ status: 'approved' })];
    await json(await edit({ ids: [a.id, b.id], discontinued: true }), 200);
    expect((await coffeeRow(a.id))?.discontinued).toBe(1);
    expect((await coffeeRow(b.id))?.discontinued).toBe(1);
    await json(await edit({ ids: [a.id], discontinued: false }), 200);
    expect((await coffeeRow(a.id))?.discontinued).toBe(0);
    expect((await auditsFor(a.id)).map((x) => x.action)).toEqual(['coffee_batch_edit', 'coffee_batch_edit']);
  });

  it('moves coffees to another roaster, with their keys and both counts', async () => {
    const from = await roasterFixture({ name: 'Batch From' });
    const to = await roasterFixture({ name: 'Batch To' });
    const a = await coffeeFixture({ roaster: from, name: 'batch move one', status: 'approved' });
    const stays = await coffeeFixture({ roaster: to, name: 'batch move two', status: 'approved' });
    await json(await edit({ ids: [a.id, stays.id], roaster: to }), 200);
    const nameKey = coffeeNameKey('batch move one', 'Batch To');
    expect(await coffeeRow(a.id)).toMatchObject({ roaster_id: to, name_key: nameKey, dedupe_key: `${to}|${nameKey}` });
    expect((await coffeeRow(stays.id))?.updated_at).toBe(stays.updatedAt);
    expect(await count(from)).toBe(0);
    expect(await count(to)).toBe(2);
    expect(await auditsFor(stays.id)).toEqual([]);
  });

  it('moves 50 coffees from different roasters within its query limit', async () => {
    const to = await roasterFixture({ name: 'Batch Fifty' });
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push((await coffeeFixture({ status: 'approved', name: `batch fifty ${i}` })).id);
    await json(await edit({ ids, roaster: to }), 200);
    expect(await count(to)).toBe(51);
    expect(h.lastLog().queries).toBeLessThanOrEqual(10);
  });

  it('changes nothing when a coffee would be a duplicate, and names the other one', async () => {
    const to = await roasterFixture({ name: 'Batch Clash' });
    const there = await coffeeFixture({ roaster: to, name: 'sidamo', status: 'approved' });
    const a = await coffeeFixture({ name: 'sidamo', status: 'approved' });
    const b = await coffeeFixture({ name: 'huila', status: 'approved' });
    const body = await json<{ error: string; existing: { id: string } }>(await edit({ ids: [b.id, a.id], roaster: to }), 409);
    expect(body).toMatchObject({ error: 'duplicate', existing: { id: there.id } });
    expect((await coffeeRow(b.id))?.roaster_id).toBe(b.roaster);
    // Two of the chosen ones that would be the same coffee there.
    const c = await coffeeFixture({ name: 'cauca', status: 'approved' });
    const d = await coffeeFixture({ name: 'cauca', status: 'approved' });
    await json(await edit({ ids: [c.id, d.id], roaster: to }), 409);
    expect((await coffeeRow(c.id))?.roaster_id).toBe(c.roaster);
  });

  it('refuses a merged or unknown coffee or roaster, more than 50, and both changes at once', async () => {
    const a = await coffeeFixture({ status: 'approved' });
    const merged = await coffeeFixture({ status: 'approved' });
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", a.id, merged.id);
    await json(await edit({ ids: [a.id, merged.id], discontinued: true }), 409);
    await json(await edit({ ids: [a.id], roaster: a.id }), 400);
    await json(await edit({ ids: [a.id] }), 400);
    await json(await edit({ ids: [a.id], discontinued: true, roaster: a.roaster }), 400);
    await json(await edit({ ids: Array.from({ length: 51 }, () => a.id), discontinued: true }), 400);
    expect((await coffeeRow(a.id))?.discontinued).toBe(0);
  });

  it('deletes several coffees, or none', async () => {
    const [a, b] = [await coffeeFixture({ status: 'approved' }), await coffeeFixture()];
    const gone = await coffeeFixture({ status: 'deleted' });
    const del = (ids: string[]) => h.call('POST', '/v1/admin/coffees/delete-batch', { json: { ids } });
    await json(await del([a.id, gone.id]), 409);
    expect((await coffeeRow(a.id))?.status).toBe('approved');
    await json(await del([a.id, b.id]), 200);
    expect((await coffeeRow(a.id))?.status).toBe('deleted');
    expect((await coffeeRow(b.id))?.status).toBe('deleted');
  });
});

describe('POST /v1/admin/coffees/restore-batch', () => {
  const restore = (ids: string[]) => h.call('POST', '/v1/admin/coffees/restore-batch', { json: { ids } });
  const gone = async (status: string, code?: string, change: { roaster?: string; name?: string } = {}) => {
    const coffee = await coffeeFixture({ status, ...change, ...(code === undefined ? {} : { barcode: code }) });
    if (code !== undefined) await sql('DELETE FROM barcodes WHERE coffee_id = ?', coffee.id);
    return coffee;
  };
  const holder = async (code: string) => (await row<{ coffee_id: string }>('SELECT coffee_id FROM barcodes WHERE barcode = ?', code))?.coffee_id;
  const statuses = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await row<{ status: string }>('SELECT status FROM coffees WHERE id = ?', id))?.status));

  it('brings back deleted and rejected ones with their codes, and says which were taken', async () => {
    const [a, b, c, d] = [await gone('deleted', ean(40)), await gone('rejected', ean(41)), await gone('deleted', ean(42)), await gone('deleted', ean(40))];
    const other = await coffeeFixture({ status: 'approved', barcode: ean(42) });
    for (const key of ['coffees.deleted', 'coffees.rejected', 'coffees.approved']) await sql('INSERT INTO stats (key, value, updated_at) VALUES (?, 10, 1) ON CONFLICT (key) DO UPDATE SET value = 10', key);
    const ids = [d.id, c.id, b.id, a.id];
    const body = await json<{ barcodesTaken: string[] }>(await restore(ids), 200);
    expect(body).toMatchObject({ ids, status: 'approved' });
    expect(body.barcodesTaken.sort()).toEqual([ean(40), ean(42)].sort());
    expect(h.lastLog().queries).toBe(13);
    expect(await statuses(...ids)).toEqual(['approved', 'approved', 'approved', 'approved']);
    // Two of them had the same one: the first chosen gets it.
    expect([await holder(ean(40)), await holder(ean(41)), await holder(ean(42))]).toEqual([d.id, b.id, other.id]);
    expect([await stat('coffees.deleted'), await stat('coffees.rejected'), await stat('coffees.approved')]).toEqual([7, 9, 14]);
    expect((await auditsFor(b.id)).map((x) => x.action)).toEqual(['coffee_restore']);
  });

  it('changes nothing when one would be a duplicate, or is not gone', async () => {
    const roaster = await roasterFixture();
    const fine = await gone('deleted');
    const twin = await gone('deleted', undefined, { roaster, name: 'Same one' });
    const again = await gone('rejected', undefined, { roaster, name: 'Same one' });
    expect(await json(await restore([fine.id, twin.id, again.id]), 409)).toMatchObject({ error: 'duplicate', existing: { name: 'Same one' } });
    const live = await coffeeFixture({ status: 'approved', roaster, name: 'Same one' });
    const existing = { existing: { id: live.id, name: 'Same one' } };
    expect(await json(await restore([fine.id, twin.id]), 409)).toMatchObject({ error: 'duplicate', ...existing });
    expect(await json(await h.call('POST', `/v1/admin/coffees/${twin.id}/restore`, { ifMatch: twin.updatedAt }), 409)).toMatchObject({ error: 'duplicate', ...existing });
    expect(await json(await restore([fine.id, live.id]), 409)).toMatchObject({ error: 'wrong_status' });
    expect(await statuses(fine.id, twin.id, again.id)).toEqual(['deleted', 'deleted', 'rejected']);
  });

  it('restores 50, each with a code, within its query limit', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push((await gone('deleted', ean(100 + i))).id);
    expect(await json(await restore(ids), 200)).toMatchObject({ barcodesTaken: [] });
    expect(await rows('SELECT barcode FROM barcodes WHERE coffee_id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))).toHaveLength(50);
  });
});

describe('POST /v1/admin/coffees/{id}/erase', () => {
  it('erases a deleted coffee with all it has, and moves the counters', async () => {
    const keys = ['coffees.deleted', 'coffees.merged', 'coffees.approved', 'reports.open', 'suggestions.open'];
    for (const key of keys) await sql('INSERT INTO stats (key, value, updated_at) VALUES (?, 10, 1) ON CONFLICT (key) DO UPDATE SET value = 10', key);
    const coffee = await coffeeFixture({ status: 'deleted', name: 'Goner' });
    const other = await coffeeFixture({ status: 'approved' });
    const merged = await coffeeFixture({ status: 'deleted', roaster: other.roaster });
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", coffee.id, merged.id);
    await sql("INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'front', ?)", coffee.id, webp());
    for (const [target, status] of [[coffee, 'open'], [merged, 'open'], [other, 'open']] as const) {
      await sql("INSERT INTO reports (id, coffee_id, reason, created_at, status) VALUES (?, ?, 'other', 1, ?)", target.id, target.id, status);
      await sql("INSERT INTO suggestions (id, coffee_id, changes, base, status, created_at, updated_at) VALUES (?, ?, '{}', '{}', ?, 1, 1)", target.id, target.id, status);
    }
    await sql("INSERT INTO reports (id, coffee_id, reason, created_by, created_at, status) VALUES (?, ?, 'other', NULL, 1, 'resolved')", newUuidV7(5), coffee.id);

    await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/erase`, { ifMatch: 1 }), 409);
    expect(await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/erase`, { ifMatch: coffee.updatedAt }), 200)).toEqual({ id: coffee.id, erased: true });
    expect(h.lastLog().queries).toBe(12);

    expect(await row('SELECT id FROM coffees WHERE id = ?', coffee.id)).toBeNull();
    for (const table of ['coffee_origins', 'coffee_packages', 'pending_photos', 'reports', 'suggestions']) {
      expect(await rows(`SELECT coffee_id FROM ${table} WHERE coffee_id = ?`, coffee.id)).toEqual([]);
    }
    expect(await row('SELECT status, merged_into, updated_at FROM coffees WHERE id = ?', merged.id)).toEqual({ status: 'deleted', merged_into: null, updated_at: h.clock.now });
    expect(await Promise.all(keys.map(stat))).toEqual([10, 9, 10, 9, 9]);
    expect(await row('SELECT coffee_count FROM roasters WHERE id = ?', coffee.roaster)).toEqual({ coffee_count: 0 });
    const audit = await row<{ before: string }>("SELECT before FROM audit_log WHERE coffee_id = ? AND action = 'coffee_erase'", coffee.id);
    expect(JSON.parse(String(audit?.before))).toEqual({ name: 'Goner' });
  });

  it('only from deleted', async () => {
    for (const status of ['pending', 'approved', 'rejected']) {
      const coffee = await coffeeFixture({ status });
      expect(await json(await h.call('POST', `/v1/admin/coffees/${coffee.id}/erase`, { ifMatch: coffee.updatedAt }), 409)).toMatchObject({ error: 'wrong_status' });
      expect(await row('SELECT status FROM coffees WHERE id = ?', coffee.id)).toEqual({ status });
    }
  });
});

describe('POST /v1/admin/coffees/{id}/merge (block 6.4)', () => {
  it('merges field by field: the target gets the chosen fields and both codes, followers move', async () => {
    const roaster = await roasterFixture();
    const source = await coffeeFixture({ roaster, barcode: ean(6), author: 'merge-author' });
    const target = await coffeeFixture({ roaster, status: 'approved', barcode: ean(7) });
    const follower = await coffeeFixture({ roaster, status: 'approved' });
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", source.id, follower.id);
    const chosen = coffeeBody({
      id: target.id,
      name: 'The kept one',
      roaster: { id: roaster },
      packages: [{ form: 'wholeBean', barcode: ean(6) }, { form: 'ground', barcode: ean(7) }],
    });
    await json(
      await h.call('POST', `/v1/admin/coffees/${source.id}/merge`, { ifMatch: source.updatedAt, json: { into: target.id, intoUpdatedAt: target.updatedAt, coffee: chosen } }),
      200,
    );
    expect(await row('SELECT status, merged_into FROM coffees WHERE id = ?', source.id)).toEqual({ status: 'merged', merged_into: target.id });
    expect(await row('SELECT name FROM coffees WHERE id = ?', target.id)).toEqual({ name: 'The kept one' });
    expect(await rows('SELECT barcode FROM barcodes WHERE coffee_id = ? ORDER BY barcode', target.id)).toEqual([{ barcode: ean(6) }, { barcode: ean(7) }]);
    expect(await row('SELECT merged_into FROM coffees WHERE id = ?', follower.id)).toEqual({ merged_into: target.id });
    expect(await row("SELECT pending_count FROM users WHERE uid = 'merge-author'")).toEqual({ pending_count: 0 });
    expect(await row('SELECT type FROM events WHERE coffee_id = ?', source.id)).toEqual({ type: 'coffee_merged' });
  });

  it('without fields, the target stays as it is and gets the codes', async () => {
    const source = await coffeeFixture({ status: 'approved', barcode: ean(8) });
    const target = await coffeeFixture({ status: 'approved' });
    await json(await h.call('POST', `/v1/admin/coffees/${source.id}/merge`, { ifMatch: source.updatedAt, json: { into: target.id, intoUpdatedAt: target.updatedAt } }), 200);
    expect(await row('SELECT coffee_id FROM barcodes WHERE barcode = ?', ean(8))).toEqual({ coffee_id: target.id });
  });

  describe('photos', () => {
    const put = async (coffee: { id: string; updatedAt: number }, side: 'front' | 'back', bytes: number) => {
      h.clock.now += 1;
      const { updatedAt } = await json<{ updatedAt: number }>(
        await h.call('PUT', `/v1/admin/coffees/${coffee.id}/photos/${side}`, { body: webp(800, 600, bytes), headers: { 'Content-Type': 'image/webp' }, ifMatch: coffee.updatedAt }),
        200,
      );
      return { ...coffee, updatedAt };
    };
    /** What the publication leaves: the photo is no longer in D1. */
    const publish = (id: string) => sql('DELETE FROM pending_photos WHERE coffee_id = ?', id);
    const merge = async (from: { id: string; updatedAt: number }, into: { id: string; updatedAt: number }, more: Record<string, unknown> = {}) => {
      h.clock.now += 1;
      return h.call('POST', `/v1/admin/coffees/${from.id}/merge`, { ifMatch: from.updatedAt, json: { into: into.id, intoUpdatedAt: into.updatedAt, ...more } });
    };
    const photosOf = (id: string) => row('SELECT has_front_photo AS front, front_photo_of AS frontOf, has_back_photo AS back, back_photo_of AS backOf FROM coffees WHERE id = ?', id);
    const pending = async (id: string) =>
      Object.fromEntries((await rows<{ side: string; n: number }>('SELECT side, length(webp) AS n FROM pending_photos WHERE coffee_id = ?', id)).map((p) => [p.side, p.n]));
    const approved = () => coffeeFixture({ status: 'approved' });

    it('takes those of the other one when it has none: a pending one moves, a published one is noted', async () => {
      const source = await put(await put(await approved(), 'front', 100), 'back', 110);
      const target = await approved();
      await json(await merge(source, target), 200);
      expect(await photosOf(target.id)).toEqual({ front: 1, frontOf: null, back: 1, backOf: null });
      expect(await pending(target.id)).toEqual({ front: 100, back: 110 });
      expect(await pending(source.id)).toEqual({});

      const old = await put(await put(await approved(), 'front', 100), 'back', 110);
      await publish(old.id);
      const other = await approved();
      await json(await merge(old, other), 200);
      expect(await photosOf(other.id)).toEqual({ front: 1, frontOf: old.id, back: 1, backOf: old.id });
      const card = await json<{ coffee: { frontPhotoOf: string } }>(await h.call('GET', `/v1/admin/coffees/${other.id}`), 200);
      expect(card.coffee.frontPhotoOf).toBe(old.id);
    });

    it('keeps its own when both have one, unless the admin picks the other front one', async () => {
      for (const [more, expected] of [[{}, 130], [{ frontPhoto: 'into' }, 130], [{ frontPhoto: 'from' }, 100]] as const) {
        const source = await put(await put(await approved(), 'front', 100), 'back', 110);
        const target = await put(await put(await approved(), 'front', 130), 'back', 140);
        await json(await merge(source, target, more), 200);
        expect(await pending(target.id)).toEqual({ front: expected, back: 140 });
      }
      // The published one picked over one still pending.
      const source = await put(await approved(), 'front', 100);
      await publish(source.id);
      const target = await put(await approved(), 'front', 130);
      await json(await merge(source, target, { frontPhoto: 'from' }), 200);
      expect(await photosOf(target.id)).toMatchObject({ front: 1, frontOf: source.id });
      expect(await pending(target.id)).toEqual({});
    });

    it('refuses to pick a photo that is not there', async () => {
      const body = await json<{ fields: string[] }>(await merge(await approved(), await approved(), { frontPhoto: 'from' }), 400);
      expect(body.fields).toEqual(['frontPhoto']);
    });

    it('follows a chain of merges, and a new or removed photo ends it', async () => {
      const a = await put(await approved(), 'front', 100);
      await publish(a.id);
      const [b, c] = [await approved(), await approved()];
      await json(await merge(a, b), 200);
      await json(await merge({ ...b, updatedAt: h.clock.now }, c), 200);
      expect(await photosOf(c.id)).toMatchObject({ front: 1, frontOf: a.id });
      const again = await put({ ...c, updatedAt: h.clock.now }, 'back', 100);
      expect(await photosOf(c.id)).toMatchObject({ frontOf: a.id });
      await put(again, 'front', 100);
      expect(await photosOf(c.id)).toMatchObject({ front: 1, frontOf: null });

      const d = await put(await approved(), 'front', 100);
      await publish(d.id);
      const e = await approved();
      await json(await merge(d, e), 200);
      await json(await h.call('DELETE', `/v1/admin/coffees/${e.id}/photos/front`, { ifMatch: h.clock.now }), 200);
      expect(await photosOf(e.id)).toMatchObject({ front: 0, frontOf: null });
    });

    it('stays within its query limit at its largest', async () => {
      const source = await put(await put(await coffeeFixture({ author: 'photo-merge', barcode: ean(30) }), 'front', 100), 'back', 110);
      const target = await approved();
      const coffee = coffeeBody({ id: target.id, roaster: { name: 'Merge Photo Roasters' }, packages: [{ form: 'wholeBean', barcode: ean(30) }] });
      await json(await merge(source, target, { coffee }), 200);
      expect(h.lastLog().queries).toBe(35);
    });
  });

  it('a stale target stops everything (409)', async () => {
    const source = await coffeeFixture({ status: 'approved' });
    const target = await coffeeFixture({ status: 'approved' });
    const res = await h.call('POST', `/v1/admin/coffees/${source.id}/merge`, { ifMatch: source.updatedAt, json: { into: target.id, intoUpdatedAt: 1 } });
    expect(res.status).toBe(409);
    expect(await row('SELECT status FROM coffees WHERE id = ?', source.id)).toEqual({ status: 'approved' });
  });

  it('refuses itself, a merged target and an unknown target', async () => {
    const source = await coffeeFixture({ status: 'approved' });
    const merged = await coffeeFixture({ status: 'approved' });
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", source.id, merged.id);
    const call = (into: string, at: number) => h.call('POST', `/v1/admin/coffees/${source.id}/merge`, { ifMatch: source.updatedAt, json: { into, intoUpdatedAt: at } });
    expect((await call(source.id, source.updatedAt)).status).toBe(400);
    expect((await call(merged.id, merged.updatedAt)).status).toBe(409);
    expect((await call('0199ffff-0000-7000-8000-00000000beef', 1)).status).toBe(400);
  });
});

describe('photos', () => {
  it('replaces a photo (If-Match) and shows it only to the admin', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const photo = webp(800, 600, 300);
    await json(
      await h.call('PUT', `/v1/admin/coffees/${coffee.id}/photos/front`, { body: photo, headers: { 'Content-Type': 'image/webp' }, ifMatch: coffee.updatedAt }),
      200,
    );
    expect(await row('SELECT has_front_photo, has_back_photo FROM coffees WHERE id = ?', coffee.id)).toEqual({ has_front_photo: 1, has_back_photo: 0 });
    const res = await h.call('GET', `/v1/admin/coffees/${coffee.id}/photos/front`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(photo);
    expect((await h.call('GET', `/v1/admin/coffees/${coffee.id}/photos/back`)).status).toBe(404);
    expect((await h.call('GET', `/v1/admin/coffees/${coffee.id}/photos/side`)).status).toBe(404);
  });

  it.each([
    ['not a WebP', new Uint8Array([1, 2, 3, 4]), 'image/webp', 400],
    ['too wide', webp(1300, 600), 'image/webp', 400],
    ['too heavy', webp(800, 600, 130_000), 'image/webp', 413],
    ['another type', webp(), 'image/png', 415],
  ])('refuses %s', async (_name, body, type, status) => {
    const coffee = await coffeeFixture({ status: 'approved' });
    expect((await h.call('PUT', `/v1/admin/coffees/${coffee.id}/photos/back`, { body, headers: { 'Content-Type': type as string }, ifMatch: coffee.updatedAt })).status).toBe(status);
  });

  it('removes a photo, its pending bytes and records it', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const url = `/v1/admin/coffees/${coffee.id}/photos/front`;
    const put = await json<{ updatedAt: number }>(await h.call('PUT', url, { body: webp(), headers: { 'Content-Type': 'image/webp' }, ifMatch: coffee.updatedAt }), 200);
    await json(await h.call('DELETE', url, { ifMatch: put.updatedAt }), 200);
    expect(await row('SELECT has_front_photo, has_back_photo FROM coffees WHERE id = ?', coffee.id)).toEqual({ has_front_photo: 0, has_back_photo: 0 });
    expect(await row('SELECT COUNT(*) AS n FROM pending_photos WHERE coffee_id = ?', coffee.id)).toEqual({ n: 0 });
    expect(await row("SELECT COUNT(*) AS n FROM audit_log WHERE coffee_id = ? AND action = 'coffee_photo_delete'", coffee.id)).toEqual({ n: 1 });
  });

  it('does not remove the photo of a rejected coffee, nor with an old version', async () => {
    const rejected = await coffeeFixture({ status: 'rejected' });
    expect((await h.call('DELETE', `/v1/admin/coffees/${rejected.id}/photos/front`, { ifMatch: rejected.updatedAt })).status).toBe(409);
    const coffee = await coffeeFixture({ status: 'approved' });
    expect((await h.call('DELETE', `/v1/admin/coffees/${coffee.id}/photos/front`, { ifMatch: coffee.updatedAt - 1 })).status).toBe(409);
  });
});
