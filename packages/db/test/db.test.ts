import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { MAX_QUERIES_PER_REQUEST, QueryBudgetError, createDb, hasLimit, readMeta } from '../src/index.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
});

describe('migrations 0001', () => {
  it('create meta in both databases', async () => {
    expect(await readMeta(createDb(env.DB), 'database')).toMatchObject({ value: 'catalog' });
    expect(await readMeta(createDb(env.LIBRARY), 'database')).toMatchObject({ value: 'library' });
  });

  it('can be applied twice without error (already applied is skipped)', async () => {
    await expect(applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS)).resolves.toBeUndefined();
  });

  it('run with foreign keys enforced', async () => {
    for (const d1 of [env.DB, env.LIBRARY]) {
      const row = await d1.prepare('PRAGMA foreign_keys').first<{ foreign_keys: number }>();
      expect(row?.foreign_keys).toBe(1);
    }
  });

  it('enforce foreign keys in practice', async () => {
    await env.DB.batch([
      env.DB.prepare('CREATE TABLE fk_parent (id INTEGER PRIMARY KEY)'),
      env.DB.prepare('CREATE TABLE fk_child (id INTEGER PRIMARY KEY, parent INTEGER NOT NULL REFERENCES fk_parent(id))'),
    ]);
    await expect(env.DB.prepare('INSERT INTO fk_child (id, parent) VALUES (1, 99)').run()).rejects.toThrow(/FOREIGN KEY/);
  });

  it('use STRICT tables', async () => {
    await expect(
      env.DB.prepare("INSERT INTO meta (key, value, updated_at) VALUES ('x', 'y', 'not a number')").run(),
    ).rejects.toThrow();
  });
});

describe('createDb', () => {
  it('counts queries and rows read and written', async () => {
    const db = createDb(env.DB);
    await readMeta(db, 'database');
    await db.batch([
      { sql: 'INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)', params: ['a', '1', 1] },
      { sql: 'INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)', params: ['b', '2', 2] },
    ]);
    const usage = db.usage();
    expect(usage.queries).toBe(3);
    expect(usage.rowsRead).toBeGreaterThanOrEqual(1);
    expect(usage.rowsWritten).toBeGreaterThanOrEqual(2);
  });

  it('reads one meta row by key with at most one row read (Principle 1)', async () => {
    const db = createDb(env.DB);
    expect(await readMeta(db, 'missing')).toBeNull();
    await readMeta(db, 'database');
    expect(db.usage().rowsRead).toBeLessThanOrEqual(1);
  });

  it('looks meta up by primary key, never a table scan', async () => {
    const plan = await env.DB.prepare('EXPLAIN QUERY PLAN SELECT key, value, updated_at FROM meta WHERE key = ? LIMIT 1')
      .bind('database')
      .all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join('\n');
    expect(details).not.toMatch(/\bSCAN\b/);
    expect(details).toMatch(/SEARCH meta USING/);
  });

  it('refuses multi-row reads without LIMIT', async () => {
    const db = createDb(env.DB);
    await expect(db.all({ sql: 'SELECT key FROM meta' })).rejects.toBeInstanceOf(QueryBudgetError);
    await expect(db.all({ sql: 'SELECT key FROM meta ORDER BY key LIMIT ?', params: [5] })).resolves.toBeInstanceOf(Array);
  });

  it(`refuses more than ${MAX_QUERIES_PER_REQUEST} queries per request`, async () => {
    const db = createDb(env.DB);
    const many = Array.from({ length: MAX_QUERIES_PER_REQUEST }, () => ({ sql: 'SELECT 1' }));
    await db.batch(many);
    await expect(readMeta(db, 'database')).rejects.toBeInstanceOf(QueryBudgetError);
    expect(db.usage().queries).toBe(MAX_QUERIES_PER_REQUEST);
  });

  it('rolls a failing batch back as a whole', async () => {
    const db = createDb(env.DB);
    await expect(
      db.batch([
        { sql: 'INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)', params: ['rollback', 'x', 1] },
        { sql: 'INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)', params: ['database', 'dup', 1] },
      ]),
    ).rejects.toThrow();
    expect(await readMeta(db, 'rollback')).toBeNull();
  });

  it('does nothing for an empty batch', async () => {
    const db = createDb(env.DB);
    await db.batch([]);
    expect(db.usage().queries).toBe(0);
  });
});

describe('hasLimit', () => {
  it('detects LIMIT with a number or a placeholder', () => {
    expect(hasLimit('select * from t limit 10')).toBe(true);
    expect(hasLimit('SELECT * FROM t LIMIT ?')).toBe(true);
    expect(hasLimit('SELECT * FROM t')).toBe(false);
    expect(hasLimit('SELECT unlimited FROM t')).toBe(false);
  });
});
