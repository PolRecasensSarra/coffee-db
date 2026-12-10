import { utcDayKey } from '@coffee-db/db';
import { beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_UID, AUTHOR_UID, START, USER_UID, coffeeFixture, harness, row, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

describe('GET /v1/me', () => {
  it('creates the user row on first use and returns the profile (2 queries)', async () => {
    const res = await h.call('GET', '/v1/me', { as: 'user' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      notifyByEmail: true,
      acceptedTermsVersion: null,
      pendingCount: 0,
      approvedCount: 0,
      submittedToday: 0,
      banned: false,
      isAdmin: false,
      limits: { pending: 30, perDay: 20 },
    });
    expect(h.lastLog().queries).toBe(2);
    expect(await row('SELECT uid FROM users WHERE uid = ?', USER_UID)).toEqual({ uid: USER_UID });
  });

  it('then reads it with 1 query and 1 row (Principle 1: "Abrir Cuenta")', async () => {
    await h.call('GET', '/v1/me', { as: 'user' });
    expect(h.lastLog()).toMatchObject({ queries: 1, rowsRead: 1, rowsWritten: 0 });
  });

  it('says isAdmin only for a uid in ADMIN_UIDS', async () => {
    expect(await (await h.call('GET', '/v1/me', { as: 'admin' })).json()).toMatchObject({ isAdmin: true });
    expect(await (await h.call('GET', '/v1/me', { as: 'author' })).json()).toMatchObject({ isAdmin: false });
    expect(ADMIN_UID).not.toBe(AUTHOR_UID);
  });

  it('counts today only for today (UTC day)', async () => {
    await sql('UPDATE users SET day_key = ?, day_count = 5, pending_count = 3 WHERE uid = ?', utcDayKey(h.clock.now), USER_UID);
    expect(await (await h.call('GET', '/v1/me', { as: 'user' })).json()).toMatchObject({ submittedToday: 5, pendingCount: 3 });
    await sql('UPDATE users SET day_key = ? WHERE uid = ?', utcDayKey(h.clock.now) - 1, USER_UID);
    expect(await (await h.call('GET', '/v1/me', { as: 'user' })).json()).toMatchObject({ submittedToday: 0 });
  });

  it('401 anonymous', async () => {
    expect((await h.call('GET', '/v1/me', { as: 'anonymous' })).status).toBe(401);
  });
});

describe('PATCH /v1/me', () => {
  it('turns emails off and accepts a terms version (1 upsert)', async () => {
    const res = await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: false, acceptedTermsVersion: 2 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ notifyByEmail: false, acceptedTermsVersion: 2 });
    expect(h.lastLog().queries).toBe(2); // lockdown read + upsert
  });

  it('leaves the other field as it was and never lowers the terms version', async () => {
    const res = await h.call('PATCH', '/v1/me', { as: 'user', json: { acceptedTermsVersion: 1 } });
    expect(await res.json()).toMatchObject({ notifyByEmail: false, acceptedTermsVersion: 2 });
    const on = await h.call('PATCH', '/v1/me', { as: 'user', json: { notifyByEmail: true } });
    expect(await on.json()).toMatchObject({ notifyByEmail: true, acceptedTermsVersion: 2 });
  });

  it('creates the row when it does not exist yet', async () => {
    const res = await h.call('PATCH', '/v1/me', { as: 'unverified', json: { acceptedTermsVersion: 1 } });
    expect(res.status).toBe(200);
    expect(await row('SELECT accepted_terms_version AS v FROM users WHERE uid = ?', 'unverified-uid')).toEqual({ v: 1 });
  });

  it.each([
    ['an empty body', {}],
    ['a control field', { banned: false }],
    ['a counter', { pendingCount: 0 }],
    ['a role', { isAdmin: true }],
    ['a wrong type', { notifyByEmail: 'no' }],
    ['version 0', { acceptedTermsVersion: 0 }],
  ])('400 for %s', async (_name, json) => {
    const res = await h.call('PATCH', '/v1/me', { as: 'user', json });
    expect(res.status).toBe(400);
  });

  it('a banned user cannot unban themselves (no such field)', async () => {
    await sql('INSERT INTO users (uid, created_at, banned) VALUES (?, ?, 1) ON CONFLICT (uid) DO UPDATE SET banned = 1', 'banned-uid', START);
    expect((await h.call('PATCH', '/v1/me', { as: 'banned', json: { banned: 0 } })).status).toBe(400);
    expect(await row('SELECT banned FROM users WHERE uid = ?', 'banned-uid')).toEqual({ banned: 1 });
  });
});

describe('GET /v1/me/coffees', () => {
  let mine: string[] = [];

  beforeAll(async () => {
    mine = [];
    for (let i = 0; i < 5; i++) mine.push(await coffeeFixture({ author: AUTHOR_UID, status: i === 0 ? 'pending' : 'approved' }));
    await coffeeFixture({ author: USER_UID });
  });

  it('lists only my submissions, oldest change first', async () => {
    const res = await h.call('GET', '/v1/me/coffees', { as: 'author' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string; status: string; mergedInto: string | null }[]; cursor: string; more: boolean };
    expect(body.items.map((item) => item.id)).toEqual(mine);
    expect(body.items[0]).toMatchObject({ status: 'pending', mergedInto: null });
    expect(body.more).toBe(false);
    expect(h.lastLog().queries).toBe(1);
  });

  it('pages with the cursor without repeating or skipping rows that share a time', async () => {
    await sql('UPDATE coffees SET updated_at = ? WHERE created_by = ?', START + 999, AUTHOR_UID);
    const seen: string[] = [];
    let cursor = '';
    for (let page = 0; page < 5; page++) {
      const res = await h.call('GET', `/v1/me/coffees?limit=2&since=${cursor}`, { as: 'author' });
      const body = (await res.json()) as { items: { id: string }[]; cursor: string | null; more: boolean };
      seen.push(...body.items.map((item) => item.id));
      if (!body.more) break;
      cursor = body.cursor ?? '';
    }
    expect(seen.sort()).toEqual([...mine].sort());
    expect(new Set(seen).size).toBe(mine.length);
  });

  it('shows the merged-into id once merged, as a change after the cursor', async () => {
    const all = (await (await h.call('GET', '/v1/me/coffees', { as: 'author' })).json()) as { cursor: string };
    const target = await coffeeFixture({ author: null });
    await sql("UPDATE coffees SET status = 'merged', merged_into = ?, updated_at = ? WHERE id = ?", target, START + 5000, mine[1]);
    const res = await h.call('GET', `/v1/me/coffees?since=${all.cursor}`, { as: 'author' });
    const body = (await res.json()) as { items: { id: string; status: string; mergedInto: string }[] };
    expect(body.items).toEqual([expect.objectContaining({ id: mine[1], status: 'merged', mergedInto: target })]);
  });

  it.each([
    ['a bad cursor', '?since=garbage'],
    ['a limit above 50', '?limit=51'],
    ['an unknown parameter', '?uid=someone'],
    ['a repeated parameter', '?limit=1&limit=2'],
  ])('400 for %s', async (_name, query) => {
    expect((await h.call('GET', `/v1/me/coffees${query}`, { as: 'author' })).status).toBe(400);
  });

  it('a user with no submissions gets an empty list', async () => {
    const res = await h.call('GET', '/v1/me/coffees', { as: 'admin' });
    expect(await res.json()).toEqual({ items: [], cursor: null, more: false });
  });
});
