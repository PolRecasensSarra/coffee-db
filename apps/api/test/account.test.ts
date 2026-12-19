/** DELETE /v1/me (block 5.5, decision 22). */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PHOTO_DELETE_ROUNDS } from '@coffee-db/db';
import { LIBRARY_DELETE_CHUNK, LIBRARY_DELETE_ROUNDS } from '../src/routes/account.ts';
import { FIREBASE_API_KEY, START, coffeeFixture, harness, libraryRows, librarySql, row, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

beforeEach(async () => {
  h.clock.now = START;
  h.auth.calls.length = 0;
  h.auth.status = 200;
  h.auth.body = '{}';
  h.deps.lockdown.until = 0;
  await sql('DELETE FROM settings');
});

let users = 0;
const newUid = () => `delete-user-${++users}`;

async function deleteAs(uid: string, change: Record<string, unknown> = {}, target: Harness = h): Promise<Response> {
  return target.call('DELETE', '/v1/me', {
    headers: { 'X-Firebase-AppCheck': await target.appCheck(), Authorization: `Bearer ${await target.idToken(uid, change)}` },
  });
}

/** A user with a coffee, a report, an event and some library items. */
async function fullUser(items = 3): Promise<{ uid: string; coffee: string; report: string }> {
  const uid = newUid();
  const coffee = await coffeeFixture({ author: uid, status: 'pending' });
  const other = await coffeeFixture();
  const report = coffee.replace('bbbb', 'cccc');
  await sql("INSERT INTO reports (id, coffee_id, reason, created_by, created_at) VALUES (?, ?, 'spam', ?, ?)", report, other, uid, START);
  await sql("INSERT INTO events (id, type, coffee_id, uid, created_at) VALUES (?, 'coffee_submitted', ?, ?, ?)", coffee.replace('bbbb', 'eeee'), coffee, uid, START);
  await librarySql(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?2)
     INSERT INTO items (uid, kind, id, data, updated_at) SELECT ?1, 'coffee', 'item-' || i, '{}', ?3 FROM n`,
    uid,
    items,
    START,
  );
  return { uid, coffee, report };
}

async function libraryCount(uid: string): Promise<number> {
  return ((await libraryRows<{ n: number }>('SELECT count(*) AS n FROM items WHERE uid = ?', uid))[0] as { n: number }).n;
}

describe('DELETE /v1/me', () => {
  it('deletes the user, keeps their coffees without author, and deletes the Auth account', async () => {
    const { uid, coffee, report } = await fullUser();
    const keeper = await fullUser();
    const res = await deleteAs(uid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });

    expect(await row('SELECT uid FROM users WHERE uid = ?', uid)).toBeNull();
    expect(await row('SELECT created_by, status FROM coffees WHERE id = ?', coffee)).toEqual({ created_by: null, status: 'pending' });
    expect(await row('SELECT created_by FROM reports WHERE id = ?', report)).toEqual({ created_by: null });
    expect(await row('SELECT count(*) AS n FROM events WHERE uid = ?', uid)).toEqual({ n: 0 });
    expect(await libraryCount(uid)).toBe(0);

    expect(h.auth.calls).toHaveLength(1);
    expect(h.auth.calls[0]?.url).toBe('https://identitytoolkit.googleapis.com/v1/accounts:delete');
    expect(h.auth.calls[0]?.key).toBe(FIREBASE_API_KEY);
    expect(h.auth.calls[0]?.idToken.split('.')).toHaveLength(3);

    // Nobody else is touched.
    expect(await row('SELECT uid FROM users WHERE uid = ?', keeper.uid)).toEqual({ uid: keeper.uid });
    expect(await libraryCount(keeper.uid)).toBe(3);
  });

  it('needs a sign-in of less than 5 minutes, and touches nothing otherwise', async () => {
    const { uid } = await fullUser();
    const res = await deleteAs(uid, { auth_time: Math.floor(START / 1000) - 301 });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: 'forbidden', reauthenticate: true } });
    expect(await row('SELECT uid FROM users WHERE uid = ?', uid)).toEqual({ uid });
    expect(await libraryCount(uid)).toBe(3);
    expect(h.auth.calls).toHaveLength(0);
    expect((await deleteAs(uid, { auth_time: Math.floor(START / 1000) - 299 })).status).toBe(200);
  });

  it('is repeatable: an account already gone in Auth counts as done', async () => {
    const { uid } = await fullUser();
    expect((await deleteAs(uid)).status).toBe(200);
    h.auth.status = 400;
    h.auth.body = '{"error":{"message":"USER_NOT_FOUND"}}';
    expect((await deleteAs(uid)).status).toBe(200);
  });

  it('when Auth fails, the data is gone already and a retry finishes', async () => {
    const { uid } = await fullUser();
    h.auth.status = 500;
    const res = await deleteAs(uid);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: 'internal', retry: true } });
    expect(await row('SELECT uid FROM users WHERE uid = ?', uid)).toBeNull();
    h.auth.status = 200;
    expect((await deleteAs(uid)).status).toBe(200);
  });

  it('a huge library is deleted over several calls (202, then 200)', async () => {
    const total = LIBRARY_DELETE_CHUNK * LIBRARY_DELETE_ROUNDS + 5;
    const { uid } = await fullUser(total);
    const first = await deleteAs(uid);
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ deleted: false, retry: true });
    // Lockdown read + user delete + photo chunks + library chunks (the log adds the three databases).
    expect(h.lastLog().queries).toBeLessThanOrEqual(2 + PHOTO_DELETE_ROUNDS + LIBRARY_DELETE_ROUNDS);
    expect(h.auth.calls).toHaveLength(0);
    expect(await libraryCount(uid)).toBe(5);
    expect((await deleteAs(uid)).status).toBe(200);
    expect(await libraryCount(uid)).toBe(0);
  });

  it('without the web API key it refuses before deleting anything', async () => {
    const other = await harness({ FIREBASE_API_KEY: undefined });
    const { uid } = await fullUser();
    const res = await deleteAs(uid, {}, other);
    expect(res.status).toBe(503);
    expect(await row('SELECT uid FROM users WHERE uid = ?', uid)).toEqual({ uid });
    expect(await libraryCount(uid)).toBe(3);
  });

  it('locally it uses the Auth emulator, or skips Auth without it', async () => {
    const local = await harness({ ENV: 'local', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' });
    expect((await deleteAs((await fullUser()).uid, {}, local)).status).toBe(200);
    expect(local.auth.calls[0]?.url).toBe('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:delete');

    const bare = await harness({ ENV: 'local', FIREBASE_AUTH_EMULATOR_HOST: undefined });
    expect((await deleteAs((await fullUser()).uid, {}, bare)).status).toBe(200);
    expect(bare.auth.calls).toHaveLength(0);
  });

  it('waits during lockdown', async () => {
    const { uid } = await fullUser();
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    expect((await deleteAs(uid)).status).toBe(503);
    expect(await row('SELECT uid FROM users WHERE uid = ?', uid)).toEqual({ uid });
  });

  it('a user who never opened Account can still delete', async () => {
    const uid = newUid();
    expect((await deleteAs(uid)).status).toBe(200);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM users WHERE uid = ?').bind(uid).first()).toEqual({ n: 0 });
  });
});
