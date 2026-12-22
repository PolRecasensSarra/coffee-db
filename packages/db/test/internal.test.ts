/** packages/db for /v1/internal/* (block 5.7): every statement uses an index. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXPORT_TABLES, INTERNAL_QUERIES, INTERNAL_WRITES, LIBRARY_DELETE_MANY, PHOTOS_DELETE_MANY } from '../src/index.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
  await applyD1Migrations(env.PHOTOS, env.PHOTOS_MIGRATIONS);
});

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

const ALLOWED = /^SCAN (j|json_each) VIRTUAL TABLE|^SCAN CONSTANT ROW$/;

async function planOf(d1: D1Database, sql: string): Promise<string> {
  const params = Array.from({ length: countParams(sql) }, () => '[]');
  const plan = await d1.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
  return plan.results.map((r) => r.detail).filter((d) => !ALLOWED.test(d)).join('\n');
}

// Rebuilt by triggers from items (migration library/0004); only today's uploads (library/0005).
const NOT_EXPORTED = ['library.popular_counts', 'library.sync_usage'];

describe('no internal statement walks a whole table', () => {
  it.each([...Object.entries(INTERNAL_QUERIES), ...Object.entries(INTERNAL_WRITES)])('%s', async (_name, sql) => {
    const plan = await planOf(env.DB, sql);
    expect(plan).not.toMatch(/\bSCAN\b/);
    expect(plan).not.toMatch(/AUTOMATIC/);
  });

  it('deleting the photos of several accounts', async () => {
    expect(await planOf(env.PHOTOS, PHOTOS_DELETE_MANY)).not.toMatch(/\bSCAN\b/);
  });

  it('deleting several libraries', async () => {
    expect(await planOf(env.LIBRARY, LIBRARY_DELETE_MANY)).not.toMatch(/\bSCAN\b/);
  });

  it.each(Object.entries(EXPORT_TABLES))('export %s pages by its key', async (_name, table) => {
    const plan = await planOf(table.db === 'catalog' ? env.DB : env.LIBRARY, table.sql);
    expect(plan).not.toMatch(/\bSCAN\b/);
    expect(plan).not.toMatch(/TEMP B-TREE/);
    expect(countParams(table.sql)).toBe(table.keys.length + 1);
    expect(table.start).toHaveLength(table.keys.length);
  });

  it('exports every table of both databases', async () => {
    for (const [db, d1] of [['catalog', env.DB], ['library', env.LIBRARY]] as const) {
      const tables = await d1
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'")
        .all<{ name: string }>();
      for (const { name } of tables.results) {
        if (NOT_EXPORTED.includes(`${db}.${name}`)) continue;
        expect(EXPORT_TABLES, `${db}.${name}`).toHaveProperty([`${db}.${name}`]);
      }
    }
  });
});
