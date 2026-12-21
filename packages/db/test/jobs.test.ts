/** packages/db for the cron and the jobs (block 7): every statement uses an index. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { JOBS_QUERIES, JOBS_WRITES, LIBRARY_PURGE_TOMBSTONES, LIBRARY_PURGE_USAGE } from '../src/index.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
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

describe('no job statement walks a whole table', () => {
  it.each([...Object.entries(JOBS_QUERIES), ...Object.entries(JOBS_WRITES)])('%s', async (_name, sql) => {
    const plan = await planOf(env.DB, sql);
    expect(plan).not.toMatch(/\bSCAN\b/);
    expect(plan).not.toMatch(/AUTOMATIC/);
  });

  it('purging library tombstones', async () => {
    const plan = await planOf(env.LIBRARY, LIBRARY_PURGE_TOMBSTONES);
    expect(plan).not.toMatch(/\bSCAN\b/);
    expect(plan).toMatch(/items_tombstones/);
  });

  it('purging the usage of past days', async () => {
    expect(await planOf(env.LIBRARY, LIBRARY_PURGE_USAGE)).not.toMatch(/\bSCAN\b/);
  });
});
