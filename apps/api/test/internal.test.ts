/** /v1/internal/* (block 5.7): one workflow per route, repeatable, small. */
import { PHOTO_DELETE_CHUNK, PHOTO_DELETE_ROUNDS } from '@coffee-db/db';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { START, coffeeFixture, harness, libraryRows, librarySql, photosAll, photosRun, row, sql, workflowClaims, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

beforeEach(() => {
  h.clock.now += 1000;
});

async function as(workflow: string, method: string, path: string, json?: unknown): Promise<Response> {
  return h.call(method, path, {
    headers: { Authorization: `Bearer ${await h.github(workflowClaims(workflow))}` },
    ...(json === undefined ? {} : { json }),
  });
}

async function ok<T = Record<string, unknown>>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as T;
}

describe('who may call', () => {
  it.each([
    ['GET', '/v1/internal/changes?kind=coffees', 'daily.yml'],
    ['GET', '/v1/internal/export?db=catalog&table=meta', 'publish.yml'],
    ['POST', '/v1/internal/lockdown', 'publish.yml'],
    ['GET', '/v1/internal/events', 'internal-ping.yml'],
  ])('%s %s refuses %s (another workflow)', async (method, path, workflow) => {
    expect((await as(workflow, method, path, method === 'POST' ? { enabled: true } : undefined)).status).toBe(401);
  });

  it('a workflow this environment does not enable yet is refused, even on its own route', async () => {
    const strict = await harness({ GITHUB_OIDC_WORKFLOWS: 'internal-ping.yml' });
    const res = await strict.call('GET', '/v1/internal/changes?kind=coffees', {
      headers: { Authorization: `Bearer ${await strict.github(workflowClaims('publish.yml'))}` },
    });
    expect(res.status).toBe(401);
  });

  it('ping stays open to every enabled workflow', async () => {
    expect((await as('daily.yml', 'GET', '/v1/internal/ping')).status).toBe(200);
  });
});

describe('GET /v1/internal/changes', () => {
  it('pages coffees with their parts, oldest change first, never repeating one', async () => {
    const a = await coffeeFixture({ status: 'approved', barcode: '4006381333931' });
    await sql("INSERT INTO coffee_origins (coffee_id, position, country_code) VALUES (?, 0, 'ET')", a);
    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 500; page++) {
      const body = await ok<{ items: { id: string; origins: unknown[]; barcodes: string[] }[]; cursor: string; more: boolean }>(
        await as('publish.yml', 'GET', `/v1/internal/changes?kind=coffees&limit=3&cursor=${cursor}`),
      );
      const mine = body.items.find((item) => item.id === a);
      if (mine !== undefined) {
        expect(mine.origins).toHaveLength(1);
        expect(mine.barcodes).toEqual(['4006381333931']);
      }
      seen.push(...body.items.map((item) => item.id));
      cursor = body.cursor;
      if (!body.more) break;
    }
    expect(seen).toContain(a);
    expect(new Set(seen).size).toBe(seen.length);
    // Nothing new: the same cursor comes back.
    const again = await ok<{ items: unknown[]; cursor: string }>(await as('publish.yml', 'GET', `/v1/internal/changes?kind=coffees&cursor=${cursor}`));
    expect(again).toMatchObject({ items: [], cursor });
  });

  it('leaves out what changed at or after `until`', async () => {
    const id = await coffeeFixture();
    await sql('UPDATE coffees SET updated_at = ? WHERE id = ?', h.clock.now, id);
    const ids = async (until: number) => {
      const cursor = `${h.clock.now - 1}_00000000-0000-0000-0000-000000000000`;
      const body = await ok<{ items: { id: string }[] }>(await as('publish.yml', 'GET', `/v1/internal/changes?kind=coffees&until=${until}&cursor=${cursor}`));
      return body.items.map((item) => item.id);
    };
    expect(await ids(h.clock.now)).not.toContain(id);
    expect(await ids(h.clock.now + 1)).toContain(id);
  });

  it('roasters too', async () => {
    const body = await ok<{ items: { id: string }[] }>(await as('publish.yml', 'GET', '/v1/internal/changes?kind=roasters&limit=200'));
    expect(body.items.length).toBeGreaterThan(0);
  });

  it.each(['kind=photos', 'kind=coffees&cursor=yesterday', 'kind=coffees&limit=999'])('refuses ?%s', async (query) => {
    expect((await as('publish.yml', 'GET', `/v1/internal/changes?${query}`)).status).toBe(400);
  });
});

describe('photos and publish/complete', () => {
  it('gives the pending photos, then publishing sets slugs, drops those photos and moves the version once', async () => {
    const id = await coffeeFixture({ status: 'approved' });
    await sql("INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'front', ?)", id, new Uint8Array([1, 2, 3]));
    const photos = await ok<{ items: { id: string; side: string; webp: string }[] }>(await as('publish.yml', 'GET', `/v1/internal/photos?ids=${id}`));
    expect(photos.items).toEqual([{ id, side: 'front', webp: 'AQID' }]);

    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('publish_requested', '1', ?) ON CONFLICT (key) DO UPDATE SET updated_at = excluded.updated_at", h.clock.now - 10);
    const before = (await row<{ updated_at: number }>('SELECT updated_at FROM coffees WHERE id = ?', id))?.updated_at;
    const body = {
      version: 7,
      startedAt: h.clock.now - 5,
      until: h.clock.now - 60,
      cursor: { coffees: `${START}_${id}`, roasters: '' },
      slugs: [{ id, slug: 'fixture-coffee' }],
      photos: [{ id, side: 'front' }],
    };
    expect(await ok(await as('publish.yml', 'POST', '/v1/internal/publish/complete', body))).toEqual({ version: 7, repeated: false });
    expect(await row('SELECT slug, updated_at FROM coffees WHERE id = ?', id)).toEqual({ slug: 'fixture-coffee', updated_at: before });
    expect(await row('SELECT count(*) AS n FROM pending_photos WHERE coffee_id = ?', id)).toEqual({ n: 0 });
    expect(await row("SELECT value FROM meta WHERE key = 'catalog_version'")).toEqual({ value: '7' });
    expect(await row("SELECT key FROM settings WHERE key = 'publish_requested'")).toBeNull();

    expect(await row("SELECT value FROM meta WHERE key = 'last_publish_at'")).toEqual({ value: String(body.until) });
    expect(await row("SELECT value FROM meta WHERE key = 'last_publish_run_at'")).toEqual({ value: String(h.clock.now) });

    // The same version again writes the same and says so; an older one is refused.
    expect(await ok(await as('publish.yml', 'POST', '/v1/internal/publish/complete', body))).toEqual({ version: 7, repeated: true });
    expect((await as('publish.yml', 'POST', '/v1/internal/publish/complete', { ...body, version: 6 })).status).toBe(409);
  });

  it('a "Publish now" asked during the publication stays for the next one', async () => {
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('publish_requested', '1', ?) ON CONFLICT (key) DO UPDATE SET updated_at = excluded.updated_at", h.clock.now);
    const version = Number((await row<{ value: string }>("SELECT value FROM meta WHERE key = 'catalog_version'"))?.value ?? 0) + 1;
    await ok(await as('publish.yml', 'POST', '/v1/internal/publish/complete', { version, startedAt: h.clock.now - 100, until: 0, cursor: { coffees: '', roasters: '' }, slugs: [], photos: [] }));
    expect(await row("SELECT key FROM settings WHERE key = 'publish_requested'")).toEqual({ key: 'publish_requested' });
  });

  it.each([
    ['ids=not-an-id', 'GET', '/v1/internal/photos?ids=x', undefined],
    ['eleven ids', 'GET', `/v1/internal/photos?ids=${Array.from({ length: 11 }, () => '0199ffff-0000-7000-8000-000000000001').join(',')}`, undefined],
    ['a bad slug', 'POST', '/v1/internal/publish/complete', { version: 99, startedAt: 0, until: 0, cursor: { coffees: '', roasters: '' }, slugs: [{ id: '0199ffff-0000-7000-8000-000000000001', slug: 'Bad Slug!' }], photos: [] }],
  ])('400 for %s', async (_name, method, path, json) => {
    expect((await as('publish.yml', method, path, json)).status).toBe(400);
  });
});

describe('GET /v1/internal/popular', () => {
  const put = (uid: string, id: string, catalogId: string | null, deleted = false) =>
    librarySql(
      'INSERT INTO items (uid, kind, id, data, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?)',
      uid,
      'coffee',
      id,
      deleted ? null : JSON.stringify({ name: id, catalog_id: catalogId }),
      deleted ? 1 : null,
    );
  const ids = async () => (await ok<{ ids: string[] }>(await as('publish.yml', 'GET', '/v1/internal/popular'))).ids;

  beforeEach(async () => {
    await librarySql('DELETE FROM items');
    await librarySql('DELETE FROM popular_counts');
  });

  it('lists the coffees in 3 libraries or more, by people then id, one per person, without counts', async () => {
    for (const uid of ['u1', 'u2', 'u3']) await put(uid, 'c-a', 'cat-a');
    for (const uid of ['u1', 'u2']) await put(uid, 'c-b', 'cat-b');
    // Two items of the same person: still one.
    await put('u1', 'c-b2', 'cat-b');
    for (const uid of ['u1', 'u2', 'u3', 'u4']) await put(uid, 'c-c', 'cat-c');
    // Same count as cat-a: by id.
    for (const uid of ['u1', 'u2', 'u3']) await put(uid, 'c-0', 'cat-0');
    // A deleted item and a coffee that is not from the catalog do not count.
    await put('u4', 'c-a', 'cat-a', true);
    for (const uid of ['u1', 'u2', 'u3']) await put(uid, 'c-x', null);
    const res = await as('publish.yml', 'GET', '/v1/internal/popular');
    const body = await ok<Record<string, unknown>>(res);
    expect(body).toEqual({ ids: ['cat-c', 'cat-0', 'cat-a'] });
  });

  it('counts only coffees, not wishlist items', async () => {
    for (const uid of ['u1', 'u2', 'u3']) {
      await librarySql('INSERT INTO items (uid, kind, id, data, updated_at) VALUES (?, ?, ?, ?, 1)', uid, 'wishlist', 'w', JSON.stringify({ catalog_id: 'cat-w' }));
    }
    expect(await ids()).toEqual([]);
  });

  it('gives at most 20', async () => {
    for (let n = 0; n < 25; n++) for (const uid of ['u1', 'u2', 'u3']) await put(uid, `c-${n}`, `cat-${String(n).padStart(2, '0')}`);
    const list = await ids();
    expect(list).toHaveLength(20);
    expect(list[0]).toBe('cat-00');
  });

  it('deleting the coffee lowers the number', async () => {
    for (const uid of ['u1', 'u2', 'u3']) await put(uid, 'c-a', 'cat-a');
    expect(await ids()).toEqual(['cat-a']);
    await librarySql("UPDATE items SET data = NULL, deleted_at = 2 WHERE uid = 'u3'");
    expect(await ids()).toEqual([]);
  });

  it('is only for publish.yml', async () => {
    expect((await as('daily.yml', 'GET', '/v1/internal/popular')).status).toBe(401);
    expect((await h.call('GET', '/v1/internal/popular')).status).toBe(401);
  });
});

describe('events', () => {
  it('lists the unsent ones and acks them, repeatably', async () => {
    const coffee = await coffeeFixture();
    const id = '0199dddd-0000-7000-8000-000000000001';
    await sql("INSERT INTO events (id, type, coffee_id, uid, created_at) VALUES (?, 'coffee_approved', ?, NULL, ?)", id, coffee, 5);
    const list = await ok<{ items: { id: string }[] }>(await as('publish.yml', 'GET', '/v1/internal/events'));
    expect(list.items.map((e) => e.id)).toContain(id);
    expect(await ok(await as('publish.yml', 'POST', '/v1/internal/events/ack', { ids: [id] }))).toEqual({ acked: 1 });
    const notified = (await row<{ notified_at: number }>('SELECT notified_at FROM events WHERE id = ?', id))?.notified_at;
    h.clock.now += 5000;
    await ok(await as('publish.yml', 'POST', '/v1/internal/events/ack', { ids: [id] }));
    expect(await row('SELECT notified_at FROM events WHERE id = ?', id)).toEqual({ notified_at: notified });
    const after = await ok<{ items: { id: string }[] }>(await as('publish.yml', 'GET', '/v1/internal/events'));
    expect(after.items.map((e) => e.id)).not.toContain(id);
  });
});

describe('what a notice carries', () => {
  type Item = Record<string, unknown> & { id: string };
  let n = 0;
  const event = async (type: string, coffee: string | null, uid: string | null = null): Promise<string> => {
    const id = `0199abab-0000-7000-8000-${String(++n).padStart(12, '0')}`;
    await sql('INSERT INTO events (id, type, coffee_id, uid, created_at) VALUES (?, ?, ?, ?, ?)', id, type, coffee, uid, n);
    return id;
  };
  const list = async (query = '') =>
    ok<{ items: Item[]; cursor: string; more: boolean }>(await as('publish.yml', 'GET', `/v1/internal/events${query}`));
  const of = async (id: string) => (await list('?limit=500')).items.find((item) => item.id === id);

  beforeEach(async () => {
    await sql('DELETE FROM events');
  });

  it('the coffee as it is now, with its author', async () => {
    const coffee = await coffeeFixture({ author: 'notice-author' });
    const submitted = await event('coffee_submitted', coffee, 'notice-author');
    const approved = await event('coffee_approved', coffee);
    await sql("UPDATE coffees SET status = 'approved', name = ?, possible_duplicates = ? WHERE id = ?", 'n'.repeat(120), '["x"]', coffee);
    for (const id of [submitted, approved]) {
      expect(await of(id)).toMatchObject({
        coffeeName: 'n'.repeat(80),
        roasterName: expect.any(String),
        status: 'approved',
        mergedIntoStatus: null,
        author: 'notice-author',
        notify: true,
        duplicates: true,
        pendingCoffees: null,
        openReports: null,
      });
    }
  });

  it('merged, rejected, without notices and with the account deleted', async () => {
    const good = await coffeeFixture({ author: 'notice-good' });
    const merged = await coffeeFixture({ author: 'notice-quiet' });
    await sql("UPDATE coffees SET status = 'approved' WHERE id = ?", good);
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", good, merged);
    await sql("UPDATE users SET notify_by_email = 0 WHERE uid = 'notice-quiet'");
    expect(await of(await event('coffee_merged', merged))).toMatchObject({
      status: 'merged',
      mergedIntoStatus: 'approved',
      notify: false,
      duplicates: false,
    });

    const rejected = await coffeeFixture({ author: 'notice-gone' });
    await sql("UPDATE coffees SET status = 'rejected' WHERE id = ?", rejected);
    const id = await event('coffee_rejected', rejected);
    await sql("DELETE FROM users WHERE uid = 'notice-gone'");
    expect(await of(id)).toMatchObject({ status: 'rejected', author: null, notify: null });
  });

  it('alerts without a coffee, and the summary with its counters', async () => {
    await sql("DELETE FROM stats WHERE key IN ('coffees.pending', 'reports.open', 'suggestions.open')");
    await sql("INSERT INTO stats (key, value, updated_at) VALUES ('coffees.pending', 4, 1), ('reports.open', 1, 1), ('suggestions.open', 3, 1)");
    expect(await of(await event('alert.quota', null))).toMatchObject({
      coffeeName: null,
      status: null,
      author: null,
      notify: null,
      pendingCoffees: null,
    });
    expect(await of(await event('digest.daily', null))).toMatchObject({ pendingCoffees: 4, openReports: 1, openSuggestions: 3 });
  });

  it('pages oldest first', async () => {
    const ids = [await event('alert.quota', null), await event('alert.quota', null), await event('alert.quota', null)];
    const first = await list('?limit=2');
    expect(first).toMatchObject({ more: true });
    const second = await list(`?limit=2&cursor=${first.cursor}`);
    expect(second).toMatchObject({ more: false });
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(ids);
  });
});

describe('GET /v1/internal/export', () => {
  it('pages a table by its key, whole and without repeats', async () => {
    for (let i = 0; i < 5; i++) await coffeeFixture({ author: `export-user-${i}` });
    const total = (await row<{ n: number }>('SELECT count(*) AS n FROM users'))?.n as number;
    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 100; page++) {
      const body = await ok<{ items: { uid: string }[]; cursor: string | null; more: boolean }>(
        await as('daily.yml', 'GET', `/v1/internal/export?db=catalog&table=users${cursor === '' ? '' : `&cursor=${cursor}`}`),
      );
      seen.push(...body.items.map((u) => u.uid));
      if (!body.more || body.cursor === null) break;
      cursor = body.cursor;
    }
    expect(seen).toHaveLength(total);
  });

  it('copies the library and photos as base64', async () => {
    await librarySql("INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('export-lib', 'coffee', 'a', '{}', 1)");
    const lib = await ok<{ items: { uid: string }[] }>(await as('daily.yml', 'GET', '/v1/internal/export?db=library&table=items'));
    expect(lib.items.map((i) => i.uid)).toContain('export-lib');
    const coffee = await coffeeFixture();
    await sql("INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'back', ?)", coffee, new Uint8Array([255]));
    const photos = await ok<{ items: { coffee_id: string; webp: string }[] }>(await as('daily.yml', 'GET', '/v1/internal/export?db=catalog&table=pending_photos'));
    expect(photos.items.find((p) => p.coffee_id === coffee)?.webp).toBe('/w==');
  });

  it.each(['db=catalog&table=items', 'db=library&table=users', 'db=catalog&table=sqlite_master', 'db=catalog&table=meta&cursor=%%%', 'db=x&table=meta'])(
    'refuses ?%s',
    async (query) => {
      expect((await as('daily.yml', 'GET', `/v1/internal/export?${query}`)).status).toBe(400);
    },
  );
});

describe('POST /v1/internal/accounts/reconcile', () => {
  it('does in D1 what DELETE /v1/me does, for accounts gone from Auth', async () => {
    const coffee = await coffeeFixture({ author: 'gone-user' });
    await librarySql("INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('gone-user', 'coffee', 'x', '{}', 1)");
    await librarySql("INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('kept-user', 'coffee', 'x', '{}', 1)");
    expect(await ok(await as('daily.yml', 'POST', '/v1/internal/accounts/reconcile', { uids: ['gone-user'] }))).toEqual({ done: true });
    expect(await row("SELECT uid FROM users WHERE uid = 'gone-user'")).toBeNull();
    expect(await row('SELECT created_by FROM coffees WHERE id = ?', coffee)).toEqual({ created_by: null });
    expect(await libraryRows("SELECT uid FROM items WHERE uid IN ('gone-user', 'kept-user')")).toEqual([{ uid: 'kept-user' }]);
    // Repeatable.
    expect(await ok(await as('daily.yml', 'POST', '/v1/internal/accounts/reconcile', { uids: ['gone-user'] }))).toEqual({ done: true });
  });

  it('removes their photos first, over several calls, and nobody else\'s', async () => {
    const seed = (uid: string, count: number) =>
      photosRun(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?2)
         INSERT INTO photos (uid, coffee_id, photo_id, bytes, updated_at) SELECT ?1, 'p' || i, printf('%064d', i), x'00', 1 FROM n`,
        uid,
        count,
      );
    const all = PHOTO_DELETE_CHUNK * PHOTO_DELETE_ROUNDS + 5;
    await seed('gone-photos-1', all - 3);
    await seed('gone-photos-2', 3);
    await seed('kept-photos', 2);
    await sql("INSERT INTO users (uid, created_at) VALUES ('gone-photos-1', 1)");
    await librarySql("INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('gone-photos-1', 'coffee', 'p0', '{}', 1)");
    const call = async () => ok(await as('daily.yml', 'POST', '/v1/internal/accounts/reconcile', { uids: ['gone-photos-1', 'gone-photos-2'] }));
    const left = () => photosAll("SELECT uid, count(*) AS n FROM photos WHERE uid LIKE '%-photos%' GROUP BY uid ORDER BY uid");

    // Cut halfway: the account is still found by the next daily run.
    expect(await call()).toEqual({ done: false });
    expect(await row("SELECT uid FROM users WHERE uid = 'gone-photos-1'")).not.toBeNull();
    expect(await libraryRows("SELECT id FROM items WHERE uid = 'gone-photos-1'")).toHaveLength(1);

    expect(await call()).toEqual({ done: true });
    expect(await left()).toEqual([{ uid: 'kept-photos', n: 2 }]);
    expect(await row("SELECT uid FROM users WHERE uid = 'gone-photos-1'")).toBeNull();
    expect(await libraryRows("SELECT id FROM items WHERE uid = 'gone-photos-1'")).toEqual([]);
  });

  it.each([[{ uids: [] }], [{ uids: ["x' OR 1=1"] }], [{ uids: Array.from({ length: 51 }, (_, i) => `u${i}`) }]])('400 for %j', async (body) => {
    expect((await as('daily.yml', 'POST', '/v1/internal/accounts/reconcile', body)).status).toBe(400);
  });
});

describe('POST /v1/internal/lockdown', () => {
  it('turns it on and off with an audit row', async () => {
    await ok(await as('lockdown.yml', 'POST', '/v1/internal/lockdown', { enabled: true }));
    expect(await row("SELECT value FROM settings WHERE key = 'lockdown'")).toEqual({ value: '{"enabled":true}' });
    await ok(await as('lockdown.yml', 'POST', '/v1/internal/lockdown', { enabled: false }));
    expect(await row("SELECT count(*) AS n FROM audit_log WHERE admin_uid = 'github:lockdown.yml'")).toEqual({ n: 2 });
  });
});

describe('GET /v1/internal/state', () => {
  it('says where the publication and the backups are', async () => {
    await sql("DELETE FROM meta WHERE key IN ('catalog_version','publish_cursor','last_change_at','last_publish_at','backups')");
    expect(await ok(await as('publish.yml', 'GET', '/v1/internal/state'))).toMatchObject({
      catalogVersion: 0,
      publishCursor: { coffees: '', roasters: '' },
      lastChangeAt: null,
      lastPublishAt: null,
      backups: [],
    });
    for (const [key, value] of [['catalog_version', '3'], ['publish_cursor', '{"coffees":"a","roasters":""}'], ['backups', '["prod-2026-12-28-030412"]'], ['last_change_at', '5'], ['last_publish_at', '4']]) {
      await sql('INSERT INTO meta (key, value, updated_at) VALUES (?, ?, 1)', key, value);
    }
    const state = await ok<{ schemaVersion: number }>(await as('daily.yml', 'GET', '/v1/internal/state'));
    expect(state).toMatchObject({ catalogVersion: 3, publishCursor: { coffees: 'a', roasters: '' }, lastChangeAt: 5, lastPublishAt: 4, backups: ['prod-2026-12-28-030412'] });
    expect(state.schemaVersion).toBeGreaterThan(0);
  });

  it('lists the roasters deleted since the last publication', async () => {
    await sql("INSERT INTO meta (key, value, updated_at) VALUES ('last_publish_at', '100', 1) ON CONFLICT (key) DO UPDATE SET value = '100'");
    const id = (n: number) => `0199cccc-0000-7000-8000-00000000000${n}`;
    for (const [n, action, at] of [[1, 'roaster_delete', 99], [2, 'roaster_delete', 100], [3, 'roaster_edit', 101]] as const) {
      await sql("INSERT INTO audit_log (id, admin_uid, action, roaster_id, created_at) VALUES (?, 'a', ?, ?, ?)", id(n), action, id(n), at);
    }
    expect(await ok(await as('publish.yml', 'GET', '/v1/internal/state'))).toMatchObject({ deletedRoasters: [id(2)], deletedCoffees: [] });
  });

  it('lists the coffees deleted forever since the last publication', async () => {
    await sql("INSERT INTO meta (key, value, updated_at) VALUES ('last_publish_at', '100', 1) ON CONFLICT (key) DO UPDATE SET value = '100'");
    const id = (n: number) => `0199dddd-0000-7000-8000-00000000000${n}`;
    for (const [n, action, at] of [[1, 'coffee_erase', 99], [2, 'coffee_erase', 100], [3, 'coffee_delete', 101]] as const) {
      await sql("INSERT INTO audit_log (id, admin_uid, action, coffee_id, created_at) VALUES (?, 'a', ?, ?, ?)", id(n), action, id(n), at);
    }
    expect(await ok(await as('publish.yml', 'GET', '/v1/internal/state'))).toMatchObject({ deletedCoffees: [id(2)] });
  });

  it('refuses other workflows', async () => {
    expect((await as('lockdown.yml', 'GET', '/v1/internal/state')).status).toBe(401);
  });
});

describe('POST /v1/internal/jobs/report', () => {
  const alertRows = async (code: string) => (await row<{ n: number }>('SELECT count(*) AS n FROM events WHERE type = ?', `alert.${code}`))?.n;

  it('keeps how the job ended and raises each alert once a day', async () => {
    const backups = ['prod-2026-12-27-030409', 'prod-2026-12-28-030412'];
    const body = { job: 'daily', startedAt: 10, ok: true, backups, files: 3, counts: { 'catalog.coffees': 2 }, alerts: ['backup_history', 'signup_spike', 'signup_spike'] };
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', body));
    expect(JSON.parse((await row<{ value: string }>("SELECT value FROM meta WHERE key = 'job.daily'"))?.value ?? '{}')).toEqual({
      startedAt: 10,
      finishedAt: h.clock.now,
      ok: true,
      files: 3,
      counts: { 'catalog.coffees': 2 },
    });
    expect(await row("SELECT value FROM meta WHERE key = 'backups'")).toEqual({ value: JSON.stringify(backups) });
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', body));
    expect(await alertRows('backup_history')).toBe(1);
    expect(await alertRows('signup_spike')).toBe(1);
    h.clock.now += 86_400_000;
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', body));
    expect(await alertRows('backup_history')).toBe(2);
  });

  it('a failed backup raises backup_failed the same day, once; a failed publication does not', async () => {
    h.clock.now += 86_400_000;
    const before = (await alertRows('backup_failed')) ?? 0;
    await ok(await as('publish.yml', 'POST', '/v1/internal/jobs/report', { job: 'publish', startedAt: 1, ok: false }));
    await ok(await as('publish.yml', 'POST', '/v1/internal/jobs/report', { job: 'rebuild', startedAt: 1, ok: false }));
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', { job: 'daily', startedAt: 1, ok: true }));
    expect(await alertRows('backup_failed')).toBe(before);
    const failed = { job: 'daily', startedAt: 1, ok: false, alerts: ['auth_hashes_missing'] };
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', failed));
    await ok(await as('daily.yml', 'POST', '/v1/internal/jobs/report', failed));
    expect(await alertRows('backup_failed')).toBe(before + 1);
    expect(await alertRows('auth_hashes_missing')).toBe(1);
  });

  it('only the daily backup changes the list of backups', async () => {
    await ok(await as('publish.yml', 'POST', '/v1/internal/jobs/report', { job: 'publish', startedAt: 1, ok: false, backups: ['dev-2020-01-01-000000'] }));
    expect(await row('SELECT value FROM meta WHERE value = ?', '["dev-2020-01-01-000000"]')).toBeNull();
  });

  it.each([
    [{ job: 'other', startedAt: 1, ok: true }],
    [{ job: 'daily', startedAt: 1, ok: true, alerts: ['made_up'] }],
    [{ job: 'daily', startedAt: 1, ok: true, backups: ['main'] }],
    [{ job: 'daily', startedAt: 1, ok: true, extra: 1 }],
  ])('400 for %j', async (body) => {
    expect((await as('daily.yml', 'POST', '/v1/internal/jobs/report', body)).status).toBe(400);
  });

  it('refuses other workflows', async () => {
    expect((await as('internal-ping.yml', 'POST', '/v1/internal/jobs/report', { job: 'daily', startedAt: 1, ok: true })).status).toBe(401);
  });
});
