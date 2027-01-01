/** Roasters, users, reports and the system routes of the admin API (block 5.6). */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, coffeeFixture, harness, roasterFixture, row, rows, sql, stat, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

beforeEach(() => {
  h.clock.now += 1000;
});

async function roasterAt(id: string): Promise<number> {
  return ((await row<{ updated_at: number }>('SELECT updated_at FROM roasters WHERE id = ?', id)) as { updated_at: number }).updated_at;
}

describe('roasters', () => {
  it('finds a roaster by any part of its name, without accents', async () => {
    const id = await roasterFixture({ name: 'El Magnífico' });
    const res = await h.call('GET', '/v1/admin/roasters?q=mag');
    const found = ((await res.json()) as { items: { id: string; coffeeCount: number; countryCode: string | null; website: string | null }[] }).items.find((r) => r.id === id);
    expect(found).toMatchObject({ coffeeCount: 1, countryCode: null, website: null });
  });

  it('counts a roaster as new only while it has a coffee in the queue', async () => {
    const count = async (path: string) => {
      const body = (await (await h.call('GET', path)).json()) as { roastersPending?: number; counts?: { roastersPending: number } };
      return body.counts?.roastersPending ?? body.roastersPending;
    };
    const before = await count('/v1/admin/stats');
    const id = await roasterFixture({ name: 'Zzprova', status: 'pending' });
    const coffee = await coffeeFixture({ roaster: id });
    await coffeeFixture({ roaster: id });
    const seen = async () => {
      const list = (await (await h.call('GET', '/v1/admin/roasters?q=zzprova')).json()) as { items: { id: string; isNew: unknown }[] };
      const { isNew, coffeeStates } = (await (await h.call('GET', `/v1/admin/roasters/${id}`)).json()) as { isNew: boolean; coffeeStates: string[] };
      return { list: list.items.find((r) => r.id === id)?.isNew, isNew, coffeeStates };
    };
    expect(await count('/v1/admin/stats')).toBe((before ?? 0) + 1);
    expect(await count('/v1/admin/queue')).toBe((before ?? 0) + 1);
    expect(await seen()).toEqual({ list: true, isNew: true, coffeeStates: ['pending'] });
    await h.call('POST', `/v1/admin/coffees/${coffee.id}/reject`, { ifMatch: coffee.updatedAt });
    expect(await count('/v1/admin/stats')).toBe((before ?? 0) + 1);
    await sql("UPDATE coffees SET status = 'deleted' WHERE roaster_id = ? AND status = 'pending'", id);
    expect(await count('/v1/admin/stats')).toBe(before);
    expect(await count('/v1/admin/queue')).toBe(before);
    expect(await seen()).toEqual({ list: false, isNew: false, coffeeStates: ['deleted', 'rejected'] });
  });

  it('deletes a roaster without coffees', async () => {
    const id = await roasterFixture({ status: 'pending' });
    expect((await h.call('POST', `/v1/admin/roasters/${id}/delete`, { ifMatch: 1 })).status).toBe(409);
    const res = await h.call('POST', `/v1/admin/roasters/${id}/delete`, { ifMatch: await roasterAt(id) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id, deleted: true });
    expect(await rows('SELECT id FROM roasters WHERE id = ?', id)).toEqual([]);
    expect(await row("SELECT action FROM audit_log WHERE roaster_id = ? AND action = 'roaster_delete'", id)).toEqual({ action: 'roaster_delete' });
  });

  it('deletes a roaster with all its coffees in any state, what hangs from them and the counters', async () => {
    const keys = ['coffees.pending', 'coffees.approved', 'coffees.rejected', 'coffees.merged', 'coffees.deleted', 'reports.open', 'suggestions.open'];
    for (const key of keys) await sql('INSERT INTO stats (key, value, updated_at) VALUES (?, 10, 1) ON CONFLICT (key) DO UPDATE SET value = 10', key);
    const id = await roasterFixture({ name: 'Goner' });
    const oldName = await roasterFixture();
    await sql("UPDATE roasters SET status = 'merged', merged_into = ? WHERE id = ?", id, oldName);
    const pending = await coffeeFixture({ roaster: id, author: 'goner-author' });
    const approved = await coffeeFixture({ roaster: id, status: 'approved', barcode: '8437012345678' });
    for (const status of ['rejected', 'deleted']) await coffeeFixture({ roaster: id, status });
    const twin = await coffeeFixture({ roaster: id, status: 'deleted' });
    const foreign = await coffeeFixture({ status: 'deleted' });
    for (const merged of [twin, foreign]) await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", approved.id, merged.id);
    const other = await coffeeFixture({ status: 'approved', author: 'goner-author' });
    await coffeeFixture({ roaster: other.roaster, author: 'goner-author' });
    await sql("INSERT INTO reports (id, coffee_id, reason, created_at) VALUES (?, ?, 'other', 1)", approved.id, approved.id);
    await sql("INSERT INTO suggestions (id, coffee_id, created_by, changes, base, status, created_at, updated_at) VALUES (?, ?, 'goner-author', '{}', '{}', 'open', 1, 1)", approved.id, approved.id);
    await sql('UPDATE roasters SET coffee_count = 5 WHERE id = ?', id);

    expect((await h.call('POST', `/v1/admin/roasters/${id}/delete`, { ifMatch: 1 })).status).toBe(409);
    expect(await rows('SELECT id FROM coffees WHERE roaster_id = ?', id)).toHaveLength(5);

    const res = await h.call('POST', `/v1/admin/roasters/${id}/delete`, { ifMatch: await roasterAt(id) });
    expect(res.status).toBe(200);
    expect(await rows('SELECT id FROM roasters WHERE id IN (?, ?)', id, oldName)).toEqual([]);
    expect(await rows('SELECT id FROM coffees WHERE roaster_id = ?', id)).toEqual([]);
    for (const table of ['coffee_origins', 'coffee_packages', 'barcodes', 'reports', 'suggestions']) {
      expect(await rows(`SELECT coffee_id FROM ${table} WHERE coffee_id IN (?, ?)`, pending.id, approved.id)).toEqual([]);
    }
    expect(await row('SELECT status, merged_into FROM coffees WHERE id = ?', foreign.id)).toEqual({ status: 'deleted', merged_into: null });
    expect(await row('SELECT status FROM coffees WHERE id = ?', other.id)).toEqual({ status: 'approved' });
    expect(await row("SELECT pending_count FROM users WHERE uid = 'goner-author'")).toEqual({ pending_count: 1 });
    expect(await Promise.all(keys.map(stat))).toEqual([9, 9, 9, 8, 10, 9, 9]);
    const audit = await row<{ before: string }>("SELECT before FROM audit_log WHERE roaster_id = ? AND action = 'roaster_delete'", id);
    expect(JSON.parse(audit?.before ?? '')).toEqual({ name: 'Goner', status: 'approved', coffees: 5 });
  });

  it('searches by name prefix', async () => {
    const id = await roasterFixture({ name: 'Nomad Coffee' });
    const res = await h.call('GET', '/v1/admin/roasters?q=nomad');
    expect(((await res.json()) as { items: { id: string }[] }).items.map((r) => r.id)).toContain(id);
  });

  it('lists every roaster A to Z without q, 20 at a time, leaving merged ones out', async () => {
    const names = ['Zeta Roasters', 'Alpha Beans', 'Mocca Lab', 'Beta Brew', 'Kafe Uno'];
    const ids = await Promise.all(names.map((name) => roasterFixture({ name })));
    const gone = await roasterFixture({ name: 'Aaa Merged Away' });
    await sql("UPDATE roasters SET status = 'merged', merged_into = ? WHERE id = ?", ids[0], gone);
    const pages: { items: { id: string; name: string; status: string; nameKey?: string }[]; cursor: string | null; more: boolean }[] = [];
    let cursor: string | null = null;
    do {
      const res = await h.call('GET', `/v1/admin/roasters?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(res.status).toBe(200);
      const page = (await res.json()) as (typeof pages)[number];
      pages.push(page);
      cursor = page.cursor;
    } while (cursor !== null);
    const all = pages.flatMap((page) => page.items);
    expect(new Set(all.map((r) => r.id)).size).toBe(all.length);
    expect(pages[0]?.items).toHaveLength(Math.min(2, all.length));
    expect(all.map((r) => r.id)).not.toContain(gone);
    expect(pages.at(-1)?.more).toBe(false);
    expect(all.every((r) => r.nameKey === undefined && typeof r.status === 'string')).toBe(true);
    const mine = all.filter((r) => ids.includes(r.id)).map((r) => r.name);
    expect(mine).toEqual([...names].sort());
  });

  it('lists only the new ones A to Z, paged, with their photo permission', async () => {
    const roaster = async (name: string, status: 'pending' | 'approved', coffee: string) => {
      const id = await roasterFixture({ name, status });
      await coffeeFixture({ roaster: id, status: coffee });
      return id;
    };
    const zulu = await roaster('Nova Zulu', 'pending', 'pending');
    const alfa = await roaster('Nova Alfa', 'pending', 'pending');
    const waits = await roaster('Nova Done', 'pending', 'rejected');
    const known = await roaster('Nova Known', 'approved', 'pending');
    await sql("UPDATE roasters SET photo_permission = 'yes' WHERE id = ?", alfa);
    type Body = { items: { id: string; isNew: boolean; photoPermission: string | null }[]; cursor: string | null };
    const all: Body['items'] = [];
    let cursor: string | null = null;
    do {
      const res = await h.call('GET', `/v1/admin/roasters?new=1&limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(res.status).toBe(200);
      const page = (await res.json()) as Body;
      all.push(...page.items);
      cursor = page.cursor;
    } while (cursor !== null);
    expect(all.filter((r) => [zulu, alfa, waits, known].includes(r.id))).toMatchObject([
      { id: alfa, isNew: true, photoPermission: 'yes' },
      { id: zulu, isNew: true, photoPermission: null },
    ]);
    expect(all.every((r) => r.isNew)).toBe(true);
    const found = (await (await h.call('GET', '/v1/admin/roasters?q=nova')).json()) as Body;
    expect(found.items.find((r) => r.id === alfa)).toMatchObject({ photoPermission: 'yes' });
    expect(found.items[0]).not.toHaveProperty('nameKey');
    expect((await h.call('GET', '/v1/admin/roasters?new=1&q=nova')).status).toBe(400);
    expect((await h.call('GET', '/v1/admin/roasters?new=0')).status).toBe(400);
  });

  it('refuses a broken A-to-Z cursor, and a cursor with q', async () => {
    expect((await h.call('GET', `/v1/admin/roasters?cursor=${'x'.repeat(40)}`)).status).toBe(400);
    expect((await h.call('GET', `/v1/admin/roasters?q=nomad&cursor=${'0'.repeat(40)}`)).status).toBe(400);
  });

  it('keeps finding a roaster while a generic word of its name is half typed', async () => {
    const id = await roasterFixture({ name: 'Syra Coffee' });
    const other = await roasterFixture({ name: 'Syra Cultivo' });
    const search = async (q: string) => {
      const res = await h.call('GET', `/v1/admin/roasters?q=${encodeURIComponent(q)}`);
      return ((await res.json()) as { items: { id: string }[] }).items.map((r) => r.id);
    };
    for (const q of ['Syra', 'Syra C', 'Syra Co', 'Syra Cof', 'Syra Coffe', 'Syra Coffee']) {
      expect(await search(q), q).toContain(id);
    }
    expect(await search('Syra Cof')).not.toContain(other);
    expect(await search('Syra Cu')).toEqual([other]);
  });

  it("counts the approved coffees, with a front photo and with an SCA score", async () => {
    const roaster = await roasterFixture();
    const coffees = [];
    for (const status of ['approved', 'approved', 'approved', 'pending']) coffees.push(await coffeeFixture({ roaster, status }));
    for (const c of [coffees[0]!, coffees[1]!, coffees[3]!]) await sql('UPDATE coffees SET has_front_photo = 1 WHERE id = ?', c.id);
    for (const c of [coffees[0]!, coffees[3]!]) await sql('UPDATE coffees SET sca_score = 86 WHERE id = ?', c.id);
    const res = await h.call('GET', `/v1/admin/roasters/${roaster}`);
    expect(await res.json()).toMatchObject({ stats: { approved: 3, withPhoto: 2, withSca: 1 }, photoPermission: null, photoPermissionAt: null });
  });

  it('saves and reads the photo permission', async () => {
    const id = await roasterFixture();
    const put = async (fields: Record<string, unknown>) =>
      (await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'Permission Roasters', ...fields }, ifMatch: await roasterAt(id) })).status;
    const read = async () => (await h.call('GET', `/v1/admin/roasters/${id}`)).json();
    expect(await put({ photoPermission: 'pending', photoPermissionAt: 1_765_000_000_000 })).toBe(200);
    expect(await read()).toMatchObject({ photoPermission: 'pending', photoPermissionAt: 1_765_000_000_000 });
    expect(await put({ photoPermission: null, photoPermissionAt: 1_765_000_000_000 })).toBe(200);
    expect(await read()).toMatchObject({ photoPermission: null, photoPermissionAt: null });
    expect(await put({ photoPermission: 'maybe' })).toBe(400);
  });

  it('edits with If-Match and audits', async () => {
    const id = await roasterFixture();
    const old = (await row<{ name: string }>('SELECT name FROM roasters WHERE id = ?', id))?.name;
    const res = await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'Right Side Coffee', countryCode: 'ES', website: 'https://example.com' }, ifMatch: await roasterAt(id) });
    expect(res.status).toBe(200);
    expect(await row('SELECT name, country_code, website FROM roasters WHERE id = ?', id)).toEqual({ name: 'Right Side Coffee', country_code: 'ES', website: 'https://example.com' });
    const audit = await row<{ before: string; after: string }>("SELECT before, after FROM audit_log WHERE roaster_id = ? AND action = 'roaster_edit'", id);
    const empty = { photoPermission: null, photoPermissionAt: null };
    expect(JSON.parse(audit!.before)).toEqual({ name: old, countryCode: null, website: null, ...empty });
    expect(JSON.parse(audit!.after)).toEqual({ name: 'Right Side Coffee', countryCode: 'ES', website: 'https://example.com', ...empty });
    expect((await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'Again' }, ifMatch: 1 })).status).toBe(409);
    expect((await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'x', website: 'http://plain.example' }, ifMatch: await roasterAt(id) })).status).toBe(400);
  });

  it('refuses the name of another roaster, and lets one that already had a twin be edited', async () => {
    const taken = await roasterFixture({ name: 'Taken Name' });
    const gone = await roasterFixture({ name: 'Old Name' });
    await sql("UPDATE roasters SET status = 'merged', merged_into = ? WHERE id = ?", taken, gone);
    const id = await roasterFixture({ name: 'Free Name' });
    const put = async (roaster: string, json: Record<string, unknown>) => h.call('PUT', `/v1/admin/roasters/${roaster}`, { json, ifMatch: await roasterAt(roaster) });
    const at = await roasterAt(id);
    const refused = await put(id, { name: 'TAKEN  Name Coffee', countryCode: 'ES' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'duplicate_name', existing: { id: taken, name: 'Taken Name' } });
    expect(await row('SELECT name, country_code, updated_at FROM roasters WHERE id = ?', id)).toEqual({ name: 'Free Name', country_code: null, updated_at: at });
    // The name of a merged one is free.
    expect((await put(id, { name: 'Old Name' })).status).toBe(200);
    const twin = await roasterFixture({ name: 'Taken Name' });
    expect((await put(twin, { name: 'Taken Name Coffee', countryCode: 'PT' })).status).toBe(200);
  });

  it('merging an approved roaster into a pending one approves it; a pending one does not', async () => {
    for (const status of ['approved', 'pending'] as const) {
      const [source, target] = [await roasterFixture({ status }), await roasterFixture({ status: 'pending' })];
      const res = await h.call('POST', `/v1/admin/roasters/${source}/merge`, { json: { into: target }, ifMatch: await roasterAt(source) });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await row('SELECT status FROM roasters WHERE id = ?', target)).toEqual({ status });
    }
  });

  it('merging moves every coffee (and its dedupe key) and the merged ones that pointed at it', async () => {
    const source = await roasterFixture({ status: 'pending' });
    const target = await roasterFixture();
    const older = await roasterFixture();
    await sql("UPDATE roasters SET status = 'merged', merged_into = ? WHERE id = ?", source, older);
    const coffee = await coffeeFixture({ roaster: source, status: 'approved' });
    const res = await h.call('POST', `/v1/admin/roasters/${source}/merge`, { json: { into: target }, ifMatch: await roasterAt(source) });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await row('SELECT status, merged_into FROM roasters WHERE id = ?', source)).toEqual({ status: 'merged', merged_into: target });
    const moved = await row<{ roaster_id: string; dedupe_key: string }>('SELECT roaster_id, dedupe_key FROM coffees WHERE id = ?', coffee.id);
    expect(moved?.roaster_id).toBe(target);
    expect(moved?.dedupe_key.startsWith(`${target}|`)).toBe(true);
    expect(await row('SELECT merged_into FROM roasters WHERE id = ?', older)).toEqual({ merged_into: target });
  });

  it('a coffee that already exists at the target stops the merge (409, nothing moves)', async () => {
    const source = await roasterFixture();
    const target = await roasterFixture();
    await coffeeFixture({ roaster: source, name: 'same lot', status: 'approved' });
    await coffeeFixture({ roaster: target, name: 'same lot', status: 'approved' });
    const res = await h.call('POST', `/v1/admin/roasters/${source}/merge`, { json: { into: target }, ifMatch: await roasterAt(source) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'duplicate' });
    expect(await row('SELECT status FROM roasters WHERE id = ?', source)).toEqual({ status: 'approved' });
  });
});

describe('users', () => {
  it('lists who sent something, most recent first, a page at a time', async () => {
    const add = (uid: string, lastSentAt: number | null) =>
      sql('INSERT INTO users (uid, created_at, last_sent_at) VALUES (?, 1, ?)', uid, lastSentAt);
    // Far in the future: ahead of the users other tests made.
    await add('list-older', 9_000_000_000_000);
    await add('list-newer', 9_000_000_000_002);
    await add('list-tied', 9_000_000_000_002);
    await add('list-silent', null);
    type Body = { items: { uid: string; banned: boolean }[]; cursor: string | null; more: boolean };
    const get = async (query: string) => (await (await h.call('GET', `/v1/admin/users${query}`)).json()) as Body;
    const first = await get('?limit=1');
    expect(first).toMatchObject({ items: [{ uid: 'list-tied', lastSentAt: 9_000_000_000_002, banned: false }], more: true });
    const second = await get(`?limit=1&cursor=${first.cursor}`);
    expect(second.items.map((u) => u.uid)).toEqual(['list-newer']);
    expect((await get(`?limit=1&cursor=${second.cursor}`)).items.map((u) => u.uid)).toEqual(['list-older']);
    const all = await get('');
    expect(all.items.map((u) => u.uid)).not.toContain('list-silent');
    expect((await h.call('GET', '/v1/admin/users?cursor=12')).status).toBe(400);
  });

  it('gives the last 10 things someone sent, coffees and changes together, and the states of their coffees', async () => {
    const uid = 'sender';
    const coffees = [];
    for (let n = 0; n < 8; n++) coffees.push(await coffeeFixture({ author: uid, status: n === 0 ? 'rejected' : 'approved', name: `sent ${n}` }));
    const other = await coffeeFixture({ status: 'approved', name: 'of somebody else' });
    const change = (n: number, at: number, status: string) =>
      sql(
        "INSERT INTO suggestions (id, coffee_id, created_by, changes, base, status, created_at, updated_at) VALUES (?, ?, ?, '{}', '{}', ?, ?, 1)",
        `0199eeee-0000-7000-8000-00000000020${n}`, other.id, uid, status, at,
      );
    await change(1, coffees[7]!.updatedAt + 1, 'open');
    await change(2, coffees[6]!.updatedAt + 1, 'applied');
    await change(3, 1, 'rejected');
    const body = (await (await h.call('GET', `/v1/admin/users/${uid}/sent`)).json()) as { items: Record<string, unknown>[]; states: string[] };
    expect(body.items).toHaveLength(10);
    const roasterName = (await row<{ name: string }>('SELECT name FROM roasters WHERE id = ?', coffees[7]!.roaster))?.name;
    expect(body.items.slice(0, 3)).toEqual([
      { kind: 'suggestion', id: '0199eeee-0000-7000-8000-000000000201', name: 'of somebody else', status: 'open' },
      { kind: 'coffee', id: coffees[7]!.id, name: 'sent 7', status: 'approved', roasterName },
      { kind: 'suggestion', id: '0199eeee-0000-7000-8000-000000000202', name: 'of somebody else', status: 'applied' },
    ]);
    // The oldest is left out.
    expect(body.items.at(-1)).toMatchObject({ name: 'sent 0', status: 'rejected' });
    expect([...body.states].sort()).toEqual(['approved', 'rejected']);
    expect(await (await h.call('GET', '/v1/admin/users/nobody-sent/sent')).json()).toEqual({ items: [], states: [] });
  });

  it('shows the counters, bans and unbans with audit rows', async () => {
    await coffeeFixture({ author: 'watched-user' });
    const res = await h.call('GET', '/v1/admin/users/watched-user');
    expect(await res.json()).toMatchObject({ uid: 'watched-user', pendingCount: 1, banned: false });
    expect((await h.call('POST', '/v1/admin/users/watched-user/ban')).status).toBe(200);
    expect(await row("SELECT banned FROM users WHERE uid = 'watched-user'")).toEqual({ banned: 1 });
    expect((await h.call('POST', '/v1/admin/users/watched-user/unban')).status).toBe(200);
    expect(await row("SELECT banned FROM users WHERE uid = 'watched-user'")).toEqual({ banned: 0 });
    const actions = await rows<{ action: string; after: string }>("SELECT action, after FROM audit_log WHERE action IN ('user_ban', 'user_unban') AND after LIKE '%watched-user%' ORDER BY created_at");
    expect(actions.map((a) => a.action)).toEqual(['user_ban', 'user_unban']);
  });

  it('can ban someone who never opened the app', async () => {
    expect((await h.call('POST', '/v1/admin/users/never-seen/ban')).status).toBe(200);
    expect(await row("SELECT banned FROM users WHERE uid = 'never-seen'")).toEqual({ banned: 1 });
  });
});

describe('reports', () => {
  it('lists open ones and resolves them once', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const id = '0199eeee-0000-7000-8000-000000000001';
    await sql("INSERT INTO reports (id, coffee_id, reason, created_by, created_at) VALUES (?, ?, 'wrongData', NULL, 5)", id, coffee.id);
    await sql("INSERT INTO stats (key, value, updated_at) VALUES ('reports.open', 1, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1");
    const open = await stat('reports.open');
    const list = (await (await h.call('GET', '/v1/admin/reports')).json()) as { items: { id: string }[] };
    expect(list.items.map((r) => r.id)).toContain(id);
    expect((await h.call('POST', `/v1/admin/reports/${id}/resolve`)).status).toBe(200);
    expect(await stat('reports.open')).toBe(open - 1);
    expect((await h.call('POST', `/v1/admin/reports/${id}/resolve`)).status).toBe(409);
  });

  it('names the coffee and roaster, and lists the resolved ones newest first', async () => {
    const coffee = await coffeeFixture({ status: 'approved' });
    const [older, newer] = ['0199eeee-0000-7000-8000-000000000002', '0199eeee-0000-7000-8000-000000000003'] as const;
    for (const [id, at] of [[older, 10], [newer, 11]] as const) {
      await sql("INSERT INTO reports (id, coffee_id, reason, created_by, created_at) VALUES (?, ?, 'wrongData', NULL, ?)", id, coffee.id, at);
    }
    interface Listed {
      items: { id: string; status: string; coffeeName: string | null; coffeeStatus: string | null; roasterName: string | null }[];
      cursor: string | null;
    }
    const get = async (query: string) => (await (await h.call('GET', `/v1/admin/reports${query}`)).json()) as Listed;
    const names = await row<{ name: string; roaster: string }>(
      'SELECT c.name, r.name AS roaster FROM coffees c JOIN roasters r ON r.id = c.roaster_id WHERE c.id = ?',
      coffee.id,
    );

    const open = await get('');
    expect(open.items.find((r) => r.id === older)).toMatchObject({
      status: 'open',
      coffeeName: names?.name,
      coffeeStatus: 'approved',
      roasterName: names?.roaster,
      createdBy: null,
    });

    await h.call('POST', `/v1/admin/reports/${older}/resolve`);
    await h.call('POST', `/v1/admin/reports/${newer}/resolve`);
    const first = await get('?status=resolved&limit=1');
    expect(first.items).toMatchObject([{ id: newer, status: 'resolved', coffeeName: names?.name }]);
    const second = await get(`?status=resolved&limit=1&cursor=${first.cursor}`);
    expect(second.items.map((r) => r.id)).toEqual([older]);
    expect((await h.call('GET', '/v1/admin/reports?status=foo')).status).toBe(400);
  });
});

describe('system', () => {
  it('stats are read by key', async () => {
    const body = (await (await h.call('GET', '/v1/admin/stats')).json()) as Record<string, unknown>;
    expect(body).toHaveProperty('coffees');
    expect(body).toHaveProperty('submissionsToday');
    expect(h.lastLog().queries).toBe(5);
  });

  it('lockdown on and off, seen by health, with audit rows', async () => {
    expect((await h.call('POST', '/v1/admin/lockdown', { json: { enabled: true } })).status).toBe(200);
    let health = (await (await h.call('GET', '/v1/admin/health')).json()) as { env: string; settings: { lockdown: { value: { enabled: boolean } } } };
    expect(health.env).toBe('dev');
    expect(health).toHaveProperty('version');
    expect(health.settings.lockdown.value).toEqual({ enabled: true });
    await h.call('POST', '/v1/admin/lockdown', { json: { enabled: false } });
    health = (await (await h.call('GET', '/v1/admin/health')).json()) as typeof health;
    expect(health.settings.lockdown.value).toEqual({ enabled: false });
    expect(await row("SELECT count(*) AS n FROM audit_log WHERE action IN ('lockdown_on', 'lockdown_off')")).toEqual({ n: 2 });
  });

  it('"Publish now" leaves a request for the cron', async () => {
    await h.call('POST', '/v1/admin/publish');
    expect(await row("SELECT value FROM settings WHERE key = 'publish_requested'")).toEqual({ value: String(h.clock.now) });
  });

  it('the audit log pages newest first without losing rows of the same millisecond', async () => {
    const ids = [await coffeeFixture(), await coffeeFixture(), await coffeeFixture()].map((c) => c.id);
    await h.call('POST', '/v1/admin/coffees/approve-batch', { json: { ids } });
    const seen: { action: string; adminUid: string; coffeeId: string }[] = [];
    let cursor = '';
    for (let page = 0; page < 100; page++) {
      const body = (await (await h.call('GET', `/v1/admin/audit?limit=2${cursor === '' ? '' : `&cursor=${cursor}`}`)).json()) as {
        items: { action: string; adminUid: string; coffeeId: string }[];
        cursor: string;
        more: boolean;
      };
      seen.push(...body.items);
      if (!body.more) break;
      cursor = body.cursor;
    }
    const total = (await row<{ n: number }>('SELECT count(*) AS n FROM audit_log'))?.n;
    expect(seen).toHaveLength(total as number);
    expect(seen.filter((a) => ids.includes(a.coffeeId)).map((a) => a.adminUid)).toEqual([ADMIN, ADMIN, ADMIN]);
  });

  it('filters the audit log by one coffee, one roaster or one admin (block 22)', async () => {
    const roaster = await roasterFixture();
    const { id } = await coffeeFixture({ roaster });
    const insert = 'INSERT INTO audit_log (id, admin_uid, action, coffee_id, roaster_id, created_at) VALUES (?, ?, ?, ?, ?, ?)';
    await sql(insert, '0199aaaa-0000-7000-8000-0000000000a0', ADMIN, 'coffee_approve', id, null, h.clock.now);
    await sql(insert, '0199aaaa-0000-7000-8000-0000000000a1', 'someone-else', 'roaster_edit', null, roaster, h.clock.now);
    const get = async (query: string) =>
      ((await (await h.call('GET', `/v1/admin/audit?${query}`)).json()) as { items: { action: string; adminUid: string; coffeeId: string | null; roasterId: string | null }[] }).items;
    const ofCoffee = await get(`coffee=${id}`);
    expect(ofCoffee.length).toBeGreaterThan(0);
    expect(ofCoffee.every((a) => a.coffeeId === id)).toBe(true);
    expect((await get(`roaster=${roaster}`)).map((a) => a.action)).toContain('roaster_edit');
    expect((await get('admin=someone-else')).map((a) => a.adminUid)).toEqual(['someone-else']);
    expect(await get('coffee=0199aaaa-0000-7000-8000-0000000000ff')).toEqual([]);
    expect((await h.call('GET', `/v1/admin/audit?coffee=${id}&admin=x`)).status).toBe(400);
    expect((await h.call('GET', `/v1/admin/audit?action=roaster_edit&admin=x`)).status).toBe(400);
  });

  it('gives the names, filters by kind of action and between dates', async () => {
    const roaster = await roasterFixture();
    const { id } = await coffeeFixture({ roaster });
    const insert = 'INSERT INTO audit_log (id, admin_uid, action, coffee_id, roaster_id, created_at) VALUES (?, ?, ?, ?, ?, ?)';
    await sql(insert, '0199aaaa-0000-7000-8000-0000000000b0', ADMIN, 'test_kind', id, roaster, 1000);
    await sql(insert, '0199aaaa-0000-7000-8000-0000000000b1', ADMIN, 'test_kind', null, null, 2000);
    const get = async (query: string) =>
      ((await (await h.call('GET', `/v1/admin/audit?${query}`)).json()) as { items: { createdAt: number; coffeeName: string | null; roasterName: string | null }[] }).items;
    const all = await get('action=test_kind');
    expect(all.map((a) => a.createdAt)).toEqual([2000, 1000]);
    expect(all[0]).toMatchObject({ coffeeName: null, roasterName: null });
    expect(all[1]?.coffeeName).toEqual(expect.any(String));
    expect(all[1]?.roasterName).toEqual(expect.any(String));
    expect((await get('action=test_kind&from=2000')).map((a) => a.createdAt)).toEqual([2000]);
    expect((await get('action=test_kind&to=2000')).map((a) => a.createdAt)).toEqual([1000]);
    expect((await get('action=test_kind&from=1001&to=2000'))).toEqual([]);
  });
});

describe('coffees added per week', () => {
  it('counts approved coffees by the week (Monday, UTC) they were added', async () => {
    const at = async (status: 'approved' | 'pending', ms: number) => {
      const coffee = await coffeeFixture({ status });
      await sql('UPDATE coffees SET created_at = ? WHERE id = ?', ms, coffee.id);
    };
    const read = async () => ((await (await h.call('GET', '/v1/admin/stats/added')).json()) as { weeks: { start: number; count: number }[] }).weeks;
    const before = await read();
    const current = before.at(-1)!.start;
    const week = 7 * 86_400_000;
    await at('approved', current);
    await at('approved', current - 1);
    await at('approved', current - 11 * week);
    await at('approved', current - 11 * week - 1);
    await at('pending', current);
    const after = await read();
    expect(after).toHaveLength(12);
    expect(new Date(current).getUTCDay()).toBe(1);
    expect(after.map((w) => w.start)).toEqual(Array.from({ length: 12 }, (_, n) => current - (11 - n) * week));
    const added = after.map((w, n) => w.count - before[n]!.count);
    expect(added).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
  });
});
