/**
 * What block 5 added to packages/db: per-route query maximum, one retry of
 * idempotent work on transient failures, constraint detection, the writes
 * registry (no table scan either) and the 10,000-coffee seed.
 */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CATALOG_QUERIES,
  CATALOG_WRITES,
  LIBRARY_SQL,
  PHOTOS_SQL,
  QueryBudgetError,
  STAT_KEYS,
  TransientDbError,
  constraintOf,
  createDb,
  isTransientError,
  utcDayKey,
} from '../src/index.ts';
import { seedCatalog, seedCoffeeId, seedEan, seedId } from '../src/testing.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
  await applyD1Migrations(env.PHOTOS, env.PHOTOS_MIGRATIONS);
});

/** A D1 stand-in that fails the first `failures` calls with `message`. */
function flaky(message: string, failures = 1) {
  let calls = 0;
  const fail = () => {
    calls += 1;
    if (calls <= failures) throw new Error(message);
  };
  const d1 = {
    prepare: (sql: string) => {
      const statement = env.DB.prepare(sql);
      const all = statement.all.bind(statement);
      Object.defineProperty(statement, 'all', {
        value: async () => {
          fail();
          return all();
        },
      });
      return statement;
    },
    batch: async (statements: D1PreparedStatement[]) => {
      fail();
      return env.DB.batch(statements);
    },
  } as unknown as D1Database;
  return { d1, calls: () => calls };
}

describe('per-route query maximum', () => {
  it('fails beyond the route maximum and never allows more than 50', async () => {
    const db = createDb(env.DB, { maxQueries: 2 });
    await db.first({ sql: 'SELECT 1 LIMIT 1' });
    await db.first({ sql: 'SELECT 1 LIMIT 1' });
    await expect(db.first({ sql: 'SELECT 1 LIMIT 1' })).rejects.toBeInstanceOf(QueryBudgetError);
    const capped = createDb(env.DB, { maxQueries: 500 });
    await capped.batch(Array.from({ length: 50 }, () => ({ sql: 'SELECT 1' })));
    await expect(capped.first({ sql: 'SELECT 1 LIMIT 1' })).rejects.toBeInstanceOf(QueryBudgetError);
  });

  it('returns the rows of each batch statement (RETURNING)', async () => {
    const db = createDb(env.DB);
    const [first, second] = await db.batch<{ key: string }>([
      { sql: "INSERT INTO meta (key, value, updated_at) VALUES ('ret-a', '1', 1) RETURNING key" },
      { sql: "SELECT key FROM meta WHERE key = 'ret-a' LIMIT 1" },
    ]);
    expect(first).toEqual([{ key: 'ret-a' }]);
    expect(second).toEqual([{ key: 'ret-a' }]);
  });
});

describe('transient failures (block 5, "Casuísticas")', () => {
  it('retries a read once', async () => {
    const { d1, calls } = flaky('D1_ERROR: Network connection lost.');
    const row = await createDb(d1).first<{ one: number }>({ sql: 'SELECT 1 AS one LIMIT 1' });
    expect(row).toEqual({ one: 1 });
    expect(calls()).toBe(2);
  });

  it('gives up after the second failure with TransientDbError', async () => {
    const { d1 } = flaky('D1_ERROR: Network connection lost.', 2);
    await expect(createDb(d1).first({ sql: 'SELECT 1 LIMIT 1' })).rejects.toBeInstanceOf(TransientDbError);
  });

  it('retries a batch only when it is idempotent', async () => {
    const once = flaky('D1 DB is overloaded. Too many requests queued.');
    await expect(createDb(once.d1).batch([{ sql: 'SELECT 1' }])).rejects.toBeInstanceOf(TransientDbError);
    expect(once.calls()).toBe(1);
    const again = flaky('D1 DB is overloaded. Too many requests queued.');
    await expect(createDb(again.d1).batch([{ sql: 'SELECT 1' }], { idempotent: true })).resolves.toHaveLength(1);
    expect(again.calls()).toBe(2);
  });

  it('never retries a constraint or a syntax error', async () => {
    const { d1, calls } = flaky('D1_ERROR: UNIQUE constraint failed: barcodes.barcode: SQLITE_CONSTRAINT');
    await expect(createDb(d1).batch([{ sql: 'SELECT 1' }], { idempotent: true })).rejects.toThrow(/UNIQUE/);
    expect(calls()).toBe(1);
    expect(isTransientError(new Error('near "SELEC": syntax error'))).toBe(false);
    expect(isTransientError('not an error')).toBe(false);
  });
});

describe('constraintOf', () => {
  it('names the rule D1 enforced', async () => {
    const error = await env.DB.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('database', 'x', 1)").run().catch((e: unknown) => e);
    expect(constraintOf(error)).toEqual({ kind: 'unique', detail: expect.stringContaining('meta.key') });
    const check = await env.DB.prepare("INSERT INTO stats (key, value, updated_at) VALUES ('k', -1, 1)").run().catch((e: unknown) => e);
    expect(constraintOf(check)?.kind).toBe('check');
    expect(constraintOf(new Error('FOREIGN KEY constraint failed'))?.kind).toBe('foreignKey');
    expect(constraintOf(new Error('nothing'))).toBeNull();
    expect(constraintOf(42)).toBeNull();
  });
});

describe('CATALOG_WRITES', () => {
  it.each(Object.entries(CATALOG_WRITES))('%s never scans a table', async (_name, sql) => {
    const params = Array.from({ length: countParams(sql) }, () => 'x');
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    // json_each is the list passed as a parameter, not a table.
    const tables = plan.results.map((r) => r.detail).filter((d) => !/^SCAN j VIRTUAL TABLE/.test(d));
    expect(tables.join('\n')).not.toMatch(/\bSCAN\b/);
  });

  it('bumpStat adds and never goes below zero', async () => {
    const db = createDb(env.DB);
    await db.batch([{ sql: CATALOG_WRITES.bumpStat, params: ['test.counter', 2, 1] }]);
    await db.batch([{ sql: CATALOG_WRITES.bumpStat, params: ['test.counter', 3, 2] }]);
    expect(await db.first({ sql: CATALOG_QUERIES.stat, params: ['test.counter'] })).toEqual({ key: 'test.counter', value: 5 });
    await expect(db.batch([{ sql: CATALOG_WRITES.bumpStat, params: ['test.counter', -6, 3] }])).rejects.toThrow(/CHECK/);
    await db.batch([{ sql: CATALOG_WRITES.bumpStat, params: ['test.new', -1, 3] }]);
    expect(await db.first({ sql: CATALOG_QUERIES.stat, params: ['test.new'] })).toEqual({ key: 'test.new', value: 0 });
  });

  it('createUser returns the row, also when it already exists', async () => {
    const db = createDb(env.DB);
    const first = await db.first<{ uid: string; notify_by_email: number }>({ sql: CATALOG_WRITES.createUser, params: ['w-user', 10] });
    const second = await db.first<{ uid: string; created_at: number }>({ sql: CATALOG_WRITES.createUser, params: ['w-user', 20] });
    expect(first).toMatchObject({ uid: 'w-user', notify_by_email: 1 });
    expect(second).toMatchObject({ uid: 'w-user', created_at: 10 });
  });
});

describe('LIBRARY_SQL', () => {
  it.each(Object.entries(LIBRARY_SQL))('%s never scans a table', async (_name, sql) => {
    const params = Array.from({ length: countParams(sql) }, () => 'x');
    const plan = await env.LIBRARY.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    const tables = plan.results.map((r) => r.detail).filter((d) => !/^SCAN (j|json_each) VIRTUAL TABLE|^SCAN s$|^SCAN CONSTANT ROW$/.test(d));
    expect(tables.join('\n')).not.toMatch(/\bSCAN\b/);
  });
});

describe('PHOTOS_SQL', () => {
  it.each(Object.entries(PHOTOS_SQL))('%s never scans a table', async (_name, sql) => {
    const params = Array.from({ length: countParams(sql) }, () => 'x');
    const plan = await env.PHOTOS.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    const tables = plan.results.map((r) => r.detail).filter((d) => !/^SCAN (j|json_each) VIRTUAL TABLE|^SCAN s$|^SCAN CONSTANT ROW$/.test(d));
    expect(tables.join('\n')).not.toMatch(/\bSCAN\b/);
  });
});

describe('popular_counts (migration 0004)', () => {
  it('the triggers find a person\'s coffee by catalog id without scanning', async () => {
    const sql =
      "SELECT 1 FROM items WHERE uid = ?1 AND kind = 'coffee' AND deleted_at IS NULL " +
      "AND json_extract(data, '$.catalog_id') = ?2 LIMIT 2";
    const plan = await env.LIBRARY.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind('u', 'c').all<{ detail: string }>();
    expect(plan.results.map((r) => r.detail).join('\n')).toContain('USING INDEX items_coffee_owner');
  });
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

describe('stats keys', () => {
  it('are stable strings', () => {
    expect(STAT_KEYS.coffees('pending')).toBe('coffees.pending');
    expect(STAT_KEYS.reportsOpen).toBe('reports.open');
    expect(STAT_KEYS.submissionsOn(20_000)).toBe('submissions.20000');
    expect(utcDayKey(86_400_000 * 3 + 5)).toBe(3);
  });
});

describe('seed for the budget tests', () => {
  it('builds valid ids and barcodes that the schema accepts', async () => {
    expect(seedId(2, 255)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(seedEan(0)).toMatch(/^40\d{11}$/);
    const result = await seedCatalog(env.DB, { coffees: 30, roasters: 3, users: 2 });
    expect(result).toEqual({ coffees: 30, roasters: 3, users: 2 });
    const row = await env.DB.prepare('SELECT status FROM coffees WHERE id = ?').bind(seedCoffeeId(10)).first();
    expect(row).toEqual({ status: 'pending' });
  });
});

describe('library items table (block 21.2)', () => {
  const insert = (kind: string, data: string | null, deletedAt: number | null) =>
    env.LIBRARY.prepare('INSERT INTO items (uid, kind, id, data, updated_at, deleted_at) VALUES (?, ?, ?, ?, 1, ?)')
      .bind('t-user', kind, crypto.randomUUID(), data, deletedAt)
      .run();

  it('takes an object, or a tombstone', async () => {
    await insert('coffee', '{"a":1}', null);
    await insert('recipe', null, 5);
  });

  it.each([
    ['an unknown kind', 'secrets', '{}', null],
    ['a list as data', 'coffee', '[1]', null],
    ['broken JSON', 'coffee', '{', null],
    ['data and deleted_at together', 'coffee', '{}', 5],
    ['no data and no deleted_at', 'coffee', null, null],
    ['data over 32 KB', 'coffee', JSON.stringify({ x: 'y'.repeat(33_000) }), null],
  ])('refuses %s', async (_name, kind, data, deletedAt) => {
    await expect(insert(kind as string, data as string | null, deletedAt as number | null)).rejects.toThrow(/CHECK/);
  });

  it('db.run deletes in chunks and says how many rows went', async () => {
    const db = createDb(env.LIBRARY);
    await env.LIBRARY.prepare(
      "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < 1500) INSERT INTO items (uid, kind, id, data, updated_at) SELECT 'chunked', 'coffee', 'c' || i, '{}', 1 FROM n",
    ).run();
    expect(await db.run({ sql: LIBRARY_SQL.deleteSome, params: ['chunked'] }, { idempotent: true })).toBe(1000);
    expect(await db.run({ sql: LIBRARY_SQL.deleteSome, params: ['chunked'] })).toBe(500);
    expect(await db.run({ sql: LIBRARY_SQL.deleteSome, params: ['chunked'] })).toBe(0);
    expect(db.usage().queries).toBe(3);
  });
});
