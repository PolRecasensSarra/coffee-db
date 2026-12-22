/** POST /v1/library/sync (block 21.4): last write wins, tombstones, cursors, resync. */
import { DAILY_CHARS, DAILY_ITEMS, TOMBSTONE_MS } from '@coffee-db/db';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CLOCK_MARGIN_MS } from '../src/routes/library.ts';
import { START, harness, libraryRows, librarySql, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

beforeEach(async () => {
  h.clock.now = START;
  h.deps.lockdown.until = 0;
  await sql('DELETE FROM settings');
});

interface Item {
  kind: string;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  deleted: boolean;
}

interface SyncReply {
  changes: Item[];
  cursor: string | null;
  more: boolean;
  resync: boolean;
  accepted: number;
  stamp: number | null;
}

const SAFE = START - CLOCK_MARGIN_MS;
const DAY = 24 * 60 * 60 * 1000;

let users = 0;
const newUid = () => `library-user-${++users}`;

async function headersOf(uid: string): Promise<Record<string, string>> {
  return { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(uid)}` };
}

async function sync(uid: string, json: unknown): Promise<Response> {
  return h.call('POST', '/v1/library/sync', { headers: await headersOf(uid), json });
}

async function ok(uid: string, json: unknown): Promise<SyncReply> {
  const res = await sync(uid, json);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as SyncReply;
}

const coffee = (id: string, data: Record<string, unknown> | null = { name: id }) => ({ kind: 'coffee', id, data });

/** `count` items for `uid` straight into D1, stamped `at`, `at + 1`… */
async function seedItems(uid: string, count: number, at = START): Promise<void> {
  await librarySql(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?2)
     INSERT INTO items (uid, kind, id, data, updated_at) SELECT ?1, 'coffee', 'seed-' || i, json_object('n', i), ?3 + i FROM n`,
    uid,
    count,
    at,
  );
}

describe('pushing and pulling', () => {
  it('an empty library answers nothing, with no cursor', async () => {
    expect(await ok(newUid(), { cursor: null })).toEqual({ changes: [], cursor: `0.~..${SAFE}`, more: false, resync: false, accepted: 0, stamp: null });
    expect(h.lastLog().queries).toBe(1);
  });

  it('stores what the phone sends, with the server time, and does not send it back', async () => {
    const uid = newUid();
    const reply = await ok(uid, { cursor: null, changes: [coffee('a'), coffee('b'), { kind: 'recipe', id: 'r1', data: { coffee: 'a' } }] });
    expect(reply).toMatchObject({ changes: [], accepted: 3, stamp: START, cursor: `${START}.~..${SAFE}`, more: false });
    const rows = await libraryRows<{ kind: string; id: string; data: string; updated_at: number }>(
      'SELECT kind, id, data, updated_at FROM items WHERE uid = ? ORDER BY kind, id',
      uid,
    );
    expect(rows).toEqual([
      { kind: 'coffee', id: 'a', data: '{"name":"a"}', updated_at: START },
      { kind: 'coffee', id: 'b', data: '{"name":"b"}', updated_at: START },
      { kind: 'recipe', id: 'r1', data: '{"coffee":"a"}', updated_at: START },
    ]);
  });

  it('a new phone downloads everything, then only what changed', async () => {
    const uid = newUid();
    const first = await ok(uid, { changes: [coffee('a'), coffee('b')] });
    const phone2 = await ok(uid, { cursor: null });
    expect(phone2.changes.map((item) => item.id)).toEqual(['a', 'b']);
    expect(phone2.changes[0]).toEqual({ kind: 'coffee', id: 'a', data: { name: 'a' }, updatedAt: START, deleted: false });
    expect((await ok(uid, { cursor: phone2.cursor })).changes).toEqual([]);

    h.clock.now += 1000;
    await ok(uid, { cursor: first.cursor, changes: [coffee('c')] });
    const delta = await ok(uid, { cursor: phone2.cursor });
    expect(delta.changes.map((item) => item.id)).toEqual(['c']);
  });

  it('the last write of each item wins', async () => {
    const uid = newUid();
    await ok(uid, { changes: [coffee('a', { name: 'old' })] });
    h.clock.now += 5;
    await ok(uid, { changes: [coffee('a', { name: 'new' })] });
    const all = await ok(uid, { cursor: null });
    expect(all.changes).toHaveLength(1);
    expect(all.changes[0]?.data).toEqual({ name: 'new' });
  });

  it('stamps always grow, even if the clock goes back', async () => {
    const uid = newUid();
    const a = await ok(uid, { changes: [coffee('a')] });
    h.clock.now -= 60_000;
    const b = await ok(uid, { cursor: a.cursor, changes: [coffee('b')] });
    expect(b.stamp).toBe((a.stamp as number) + 1);
    // A phone that had seen a's stamp still gets b.
    expect((await ok(uid, { cursor: `${a.stamp}.~..${SAFE}` })).changes.map((item) => item.id)).toEqual(['b']);
  });

  it('keeps fields it does not know, exactly (21.4)', async () => {
    const uid = newUid();
    const data = { name: 'Guji', future: { nested: [1, 'two', null, true], 'emoji ☕': 'sí' }, n: 1.5 };
    await ok(uid, { changes: [coffee('a', data)] });
    expect((await ok(uid, { cursor: null })).changes[0]?.data).toEqual(data);
  });

  it('a deletion is a tombstone that other phones receive, and the item can come back', async () => {
    const uid = newUid();
    const start = await ok(uid, { changes: [coffee('a')] });
    h.clock.now += 10;
    await ok(uid, { changes: [coffee('a', null)] });
    const pulled = await ok(uid, { cursor: start.cursor });
    expect(pulled.changes).toEqual([{ kind: 'coffee', id: 'a', data: null, updatedAt: START + 10, deleted: true }]);
    expect(await libraryRows('SELECT data, deleted_at FROM items WHERE uid = ?', uid)).toEqual([{ data: null, deleted_at: START + 10 }]);

    h.clock.now += 10;
    await ok(uid, { changes: [coffee('a', { name: 'back' })] });
    expect(await libraryRows('SELECT data, deleted_at FROM items WHERE uid = ?', uid)).toEqual([{ data: '{"name":"back"}', deleted_at: null }]);
  });

  it('nobody sees or touches another user\'s library', async () => {
    const alice = newUid();
    const bob = newUid();
    await ok(alice, { changes: [coffee('shared-id', { owner: 'alice' })] });
    await ok(bob, { changes: [coffee('shared-id', { owner: 'bob' })] });
    expect((await ok(alice, { cursor: null })).changes[0]?.data).toEqual({ owner: 'alice' });
    expect((await ok(bob, { cursor: null })).changes[0]?.data).toEqual({ owner: 'bob' });
  });

  it('pages of 500, in cursor order, with nothing skipped or repeated', async () => {
    const uid = newUid();
    await seedItems(uid, 1203);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 4; page++) {
      const reply: SyncReply = await ok(uid, { cursor });
      seen.push(...reply.changes.map((item) => item.id));
      cursor = reply.cursor;
      if (!reply.more) break;
    }
    expect(seen).toHaveLength(1203);
    expect(new Set(seen).size).toBe(1203);
  });

  it('pushing in the middle of a long download does not skip anything', async () => {
    const uid = newUid();
    await seedItems(uid, 600);
    const page1 = await ok(uid, { cursor: null, changes: [coffee('mine')] });
    expect(page1.more).toBe(true);
    // The cursor is the last row read, not the stamp, so the rest still comes.
    const page2 = await ok(uid, { cursor: page1.cursor });
    expect(page2.changes.map((item) => item.id)).toContain('seed-599');
  });

  it('two phones writing at once both land, with different stamps', async () => {
    const uid = newUid();
    const [a, b] = await Promise.all([ok(uid, { changes: [coffee('x', { by: 'a' })] }), ok(uid, { changes: [coffee('x', { by: 'b' })] })]);
    expect(a.stamp).not.toBe(b.stamp);
    const winner = (a.stamp as number) > (b.stamp as number) ? 'a' : 'b';
    expect((await ok(uid, { cursor: null })).changes[0]?.data).toEqual({ by: winner });
  });

  it('an old cursor means a full download (tombstones may be purged)', async () => {
    const uid = newUid();
    await ok(uid, { changes: [coffee('a')] });
    h.clock.now = START + TOMBSTONE_MS + 1;
    const reply = await ok(uid, { cursor: `${START - 1}.coffee.zzz.${START}` });
    expect(reply.resync).toBe(true);
    expect(reply.changes.map((item) => item.id)).toEqual(['a']);
    expect(reply.cursor).toBe(`${START}.coffee.a.${h.clock.now - CLOCK_MARGIN_MS}`);
    // A recent cursor does not.
    expect((await ok(uid, { cursor: reply.cursor })).resync).toBe(false);
  });

  it('a phone that syncs now and then never starts over, even with nothing new for months', async () => {
    const uid = newUid();
    let cursor = (await ok(uid, { changes: [coffee('a')] })).cursor;
    for (const days of [60, 120, 180, 240]) {
      h.clock.now = START + days * DAY;
      const reply = await ok(uid, { cursor });
      expect(reply.resync).toBe(false);
      expect(reply.changes).toEqual([]);
      cursor = reply.cursor;
    }
  });

  it('a deletion is never missed while the phone keeps syncing', async () => {
    const uid = newUid();
    const phone1 = await ok(uid, { changes: [coffee('a'), coffee('b')] });
    h.clock.now = START + 80 * DAY;
    const phone2 = await ok(uid, { cursor: null });
    await ok(uid, { cursor: phone2.cursor, changes: [coffee('a', null)] });
    h.clock.now = START + 85 * DAY;
    const pulled = await ok(uid, { cursor: phone1.cursor });
    expect(pulled.resync).toBe(false);
    expect(pulled.changes).toMatchObject([{ id: 'a', deleted: true }]);
  });

  it('every kind of block 21.1 syncs', async () => {
    const uid = newUid();
    const kinds = ['coffee', 'purchase', 'equipment', 'recipe', 'wishlist', 'settings'];
    await ok(uid, { changes: kinds.map((kind) => ({ kind, id: 'one', data: { kind } })) });
    expect((await ok(uid, { cursor: null })).changes.map((item) => item.kind).sort()).toEqual([...kinds].sort());
  });
});

describe('lockdown', () => {
  it('stops writing but not downloading', async () => {
    const uid = newUid();
    await ok(uid, { changes: [coffee('a')] });
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    h.deps.lockdown.until = 0;
    const push = await sync(uid, { changes: [coffee('b')] });
    expect(push.status).toBe(503);
    expect(((await push.json()) as { error: { code: string } }).error.code).toBe('lockdown');
    expect((await ok(uid, { cursor: null })).changes.map((item) => item.id)).toEqual(['a']);
  });
});

describe('daily maximum per user', () => {
  const usage = (uid: string) => libraryRows<{ day: number; items: number; chars: number }>('SELECT day, items, chars FROM sync_usage WHERE uid = ? ORDER BY day', uid);
  const today = Math.floor(START / DAY);
  const used = (uid: string, items: number, chars: number) =>
    librarySql('INSERT INTO sync_usage (day, uid, items, chars) VALUES (?, ?, ?, ?)', today, uid, items, chars);

  it('counts what is uploaded, deletions included, and nothing when only downloading', async () => {
    const uid = newUid();
    await ok(uid, { cursor: null });
    expect(await usage(uid)).toEqual([]);
    await ok(uid, { changes: [coffee('a', { n: 1 }), coffee('b', { n: 2 })] });
    await ok(uid, { changes: [coffee('a', null)] });
    expect(await usage(uid)).toEqual([{ day: today, items: 3, chars: 2 * '{"n":1}'.length }]);
  });

  it('a request that is refused for another reason does not count', async () => {
    const uid = newUid();
    expect((await sync(uid, { changes: [coffee('a', { notes: 'x'.repeat(33_000) })] })).status).toBe(413);
    expect((await sync(uid, { cursor: 'yesterday', changes: [coffee('a')] })).status).toBe(400);
    expect(await usage(uid)).toEqual([]);
  });

  it('a library as big as the maximum goes up in one day', async () => {
    const uid = newUid();
    const items = Array.from({ length: DAILY_ITEMS }, (_, i) => coffee(`i${i}`));
    for (let i = 0; i < items.length; i += 500) await ok(uid, { changes: items.slice(i, i + 500) });
    expect((await sync(uid, { changes: [coffee('one-more')] })).status).toBe(429);
    expect(await libraryRows('SELECT count(*) AS n FROM items WHERE uid = ?', uid)).toEqual([{ n: DAILY_ITEMS }]);
  });

  it.each([
    ['items', DAILY_ITEMS - 1, 0],
    ['characters', 0, DAILY_CHARS - 20],
  ])('past the maximum of %s it is a 429 that writes nothing, until the next UTC day', async (_name, items, chars) => {
    const uid = newUid();
    const other = newUid();
    await used(uid, items, chars);
    const refused = await sync(uid, { changes: [coffee('a'), coffee('b')] });
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('rateLimited');
    expect(h.lastLog().rowsWritten).toBe(0);
    expect(await libraryRows('SELECT id FROM items WHERE uid = ?', uid)).toEqual([]);
    expect(await usage(uid)).toEqual([{ day: today, items, chars }]);
    // Downloading, a smaller upload and other users go on.
    await ok(uid, { cursor: null });
    await ok(uid, { changes: [coffee('a')] });
    await ok(other, { changes: [coffee('a'), coffee('b')] });

    h.clock.now = (today + 1) * DAY;
    await ok(uid, { changes: [coffee('a'), coffee('b')] });
  });
});

describe('validation', () => {
  const big = 'x'.repeat(33_000);
  it.each([
    ['a bad cursor', { cursor: 'yesterday' }, 400],
    ['a cursor with SQL in it', { cursor: "1.coffee.x' OR 1=1 --" }, 400],
    ['an unknown kind', { changes: [{ kind: 'secrets', id: 'a', data: {} }] }, 400],
    ['an id with dots', { changes: [{ kind: 'coffee', id: 'a.b', data: {} }] }, 400],
    ['an empty id', { changes: [{ kind: 'coffee', id: '', data: {} }] }, 400],
    ['data that is a list', { changes: [{ kind: 'coffee', id: 'a', data: [1] }] }, 400],
    ['data missing', { changes: [{ kind: 'coffee', id: 'a' }] }, 400],
    ['an extra field', { changes: [coffee('a')], uid: 'someone-else' }, 400],
    ['an extra field in an item', { changes: [{ ...coffee('a'), uid: 'someone-else' }] }, 400],
    ['the same item twice', { changes: [coffee('a'), coffee('a', { name: 'b' })] }, 400],
    ['more than 500 items', { changes: Array.from({ length: 501 }, (_, i) => coffee(`i${i}`)) }, 400],
    ['an item over 32 KB', { changes: [coffee('a', { notes: big })] }, 413],
  ])('refuses %s', async (_name, json, status) => {
    const uid = newUid();
    expect((await sync(uid, json)).status).toBe(status);
    expect(await libraryRows('SELECT id FROM items WHERE uid = ?', uid)).toEqual([]);
  });

  it('refuses a body over 1 MB', async () => {
    const changes = Array.from({ length: 40 }, (_, i) => coffee(`i${i}`, { notes: 'x'.repeat(30_000) }));
    expect((await sync(newUid(), { changes })).status).toBe(413);
  });
});

describe('budget (Principle 1)', () => {
  it('a sync costs at most 4 queries (lockdown read and daily count included), and rows read ≈ rows changed', async () => {
    const uid = newUid();
    await seedItems(uid, 10_000);
    const cursor = `${START + 9_994}.coffee.seed-9994.${SAFE}`;
    const reply = await ok(uid, { cursor, changes: Array.from({ length: 20 }, (_, i) => coffee(`new-${i}`)) });
    expect(reply.changes).toHaveLength(5);
    const log = h.lastLog();
    expect(log.queries).toBeLessThanOrEqual(4);
    // 20 written and 5 read: a few rows each (index entries, conflict
    // checks), never the 10,000 the user has (that was 10,153 with max()).
    expect(log.rowsRead).toBeLessThanOrEqual(200);
    expect(log.rowsWritten).toBeLessThanOrEqual(61); // 3 per new item, and the daily count
  });

  it('downloading 500 items reads about 500 rows', async () => {
    const uid = newUid();
    await seedItems(uid, 10_000);
    await ok(uid, { cursor: null });
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(1_010);
  });
});
