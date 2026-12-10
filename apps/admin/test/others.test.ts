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
  it('searches by name prefix', async () => {
    const id = await roasterFixture({ name: 'Nomad Coffee' });
    const res = await h.call('GET', '/v1/admin/roasters?q=nomad');
    expect(((await res.json()) as { items: { id: string }[] }).items.map((r) => r.id)).toContain(id);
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

  it('edits with If-Match and audits', async () => {
    const id = await roasterFixture();
    const res = await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'Right Side Coffee', countryCode: 'ES', website: 'https://example.com' }, ifMatch: await roasterAt(id) });
    expect(res.status).toBe(200);
    expect(await row('SELECT name, country_code, website FROM roasters WHERE id = ?', id)).toEqual({ name: 'Right Side Coffee', country_code: 'ES', website: 'https://example.com' });
    expect(await row("SELECT action FROM audit_log WHERE roaster_id = ? AND action = 'roaster_edit'", id)).toEqual({ action: 'roaster_edit' });
    expect((await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'Again' }, ifMatch: 1 })).status).toBe(409);
    expect((await h.call('PUT', `/v1/admin/roasters/${id}`, { json: { name: 'x', website: 'http://plain.example' }, ifMatch: await roasterAt(id) })).status).toBe(400);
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
});

describe('system', () => {
  it('stats are read by key', async () => {
    const body = (await (await h.call('GET', '/v1/admin/stats')).json()) as Record<string, unknown>;
    expect(body).toHaveProperty('coffees');
    expect(body).toHaveProperty('submissionsToday');
    expect(h.lastLog().queries).toBe(4);
  });

  it('lockdown on and off, seen by health, with audit rows', async () => {
    expect((await h.call('POST', '/v1/admin/lockdown', { json: { enabled: true } })).status).toBe(200);
    let health = (await (await h.call('GET', '/v1/admin/health')).json()) as { env: string; settings: { lockdown: { value: { enabled: boolean } } } };
    expect(health.env).toBe('dev');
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
});
