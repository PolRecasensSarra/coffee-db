/** packages/db for coffee-db-admin (block 5.6): indexes, the batch assert and the counters. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_QUERIES, ADMIN_WRITES, CATALOG_QUERIES, createDb, isAbortedByAssert } from '../src/index.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
});

/** Highest parameter number: `?NNN` counts as its number, each bare `?` as the next one. */
function countParams(sql: string): number {
  let next = 0;
  let max = 0;
  for (const match of sql.matchAll(/\?(\d+)?/g)) {
    const n = match[1] === undefined ? ++next : Number(match[1]);
    next = Math.max(next, n);
    max = Math.max(max, n);
  }
  return max;
}

const ALLOWED = /^SCAN (j|k|json_each) VIRTUAL TABLE|^SCAN CONSTANT ROW$/;

describe('no admin statement walks a whole table', () => {
  it.each([...Object.entries(ADMIN_QUERIES), ...Object.entries(ADMIN_WRITES)])('%s', async (_name, sql) => {
    const params = Array.from({ length: countParams(sql) }, () => '[]');
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    const details = plan.results.map((r) => r.detail).filter((d) => !ALLOWED.test(d));
    expect(details.join('\n')).not.toMatch(/\bSCAN\b/);
    expect(details.join('\n')).not.toMatch(/AUTOMATIC/);
  });

  it('every read has a LIMIT', () => {
    for (const sql of Object.values(ADMIN_QUERIES)) expect(sql).toMatch(/\bLIMIT\b/);
  });
});

describe('assertChanges', () => {
  const put = (key: string, value: string) => ({ sql: ADMIN_WRITES.changeStats, params: [JSON.stringify({ [key]: Number(value) }), 1] });

  it('lets the batch through when the row changed', async () => {
    const db = createDb(env.DB);
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('a', '1', 10)").run();
    await db.batch([
      { sql: "UPDATE settings SET value = '2', updated_at = 11 WHERE key = 'a' AND updated_at = 10" },
      { sql: ADMIN_WRITES.assertChanges, params: [1] },
      put('assert.ok', '1'),
    ]);
    expect(await db.first({ sql: CATALOG_QUERIES.stat, params: ['assert.ok'] })).toEqual({ key: 'assert.ok', value: 1 });
  });

  it('undoes the whole batch when the row had changed (If-Match lost)', async () => {
    const db = createDb(env.DB);
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('b', '1', 10)").run();
    const error = await db
      .batch([
        { sql: "UPDATE settings SET value = '2', updated_at = 11 WHERE key = 'b' AND updated_at = 9" },
        { sql: ADMIN_WRITES.assertChanges, params: [1] },
        put('assert.bad', '1'),
      ])
      .catch((e: unknown) => e);
    expect(isAbortedByAssert(error)).toBe(true);
    expect(await db.first({ sql: CATALOG_QUERIES.stat, params: ['assert.bad'] })).toBeNull();
  });

  it('counts many rows too', async () => {
    const db = createDb(env.DB);
    await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('c1', '1', 1), ('c2', '1', 1)").run();
    await expect(
      db.batch([{ sql: "UPDATE settings SET value = '3' WHERE key IN ('c1', 'c2')" }, { sql: ADMIN_WRITES.assertChanges, params: [3] }]),
    ).rejects.toSatisfy(isAbortedByAssert);
    await db.batch([{ sql: "UPDATE settings SET value = '3' WHERE key IN ('c1', 'c2')" }, { sql: ADMIN_WRITES.assertChanges, params: [2] }]);
  });
});

describe('changeStats', () => {
  it('goes up and down in one statement, never below zero', async () => {
    const db = createDb(env.DB);
    const change = (deltas: Record<string, number>) => db.batch([{ sql: ADMIN_WRITES.changeStats, params: [JSON.stringify(deltas), 5] }]);
    await change({ 'x.a': 3, 'x.b': 1 });
    await change({ 'x.a': -1, 'x.b': -5, 'x.c': -2 });
    const rows = await db.all({ sql: ADMIN_QUERIES.statsRange, params: ['x.', 'x/'] });
    expect(rows).toEqual([
      { key: 'x.a', value: 2 },
      { key: 'x.b', value: 0 },
      { key: 'x.c', value: 0 },
    ]);
  });
});
