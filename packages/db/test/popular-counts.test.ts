/** popular_counts (migration 0004): the triggers keep "catalog coffee -> people" exact. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LIBRARY_SQL } from '../src/index.ts';

beforeAll(async () => {
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
});

beforeEach(async () => {
  await env.LIBRARY.prepare('DELETE FROM items').run();
  await env.LIBRARY.prepare('DELETE FROM popular_counts').run();
});

interface Item {
  kind: string;
  id: string;
  data: Record<string, unknown> | null;
}

async function upsert(uid: string, items: Item[], now: number): Promise<void> {
  await env.LIBRARY.prepare(LIBRARY_SQL.upsertItems).bind(uid, JSON.stringify(items), now).all();
}

const toObject = (rows: { id: string; users: number }[]) => Object.fromEntries(rows.map((r) => [r.id, r.users]));

async function counts(): Promise<Record<string, number>> {
  const { results } = await env.LIBRARY.prepare('SELECT catalog_id AS id, users FROM popular_counts').all<{ id: string; users: number }>();
  return toObject(results);
}

async function truth(): Promise<Record<string, number>> {
  const { results } = await env.LIBRARY.prepare(
    "SELECT json_extract(data, '$.catalog_id') AS cid, COUNT(DISTINCT uid) AS users FROM items " +
      "WHERE kind = 'coffee' AND deleted_at IS NULL AND json_extract(data, '$.catalog_id') IS NOT NULL GROUP BY cid",
  ).all<{ cid: string; users: number }>();
  return toObject(results.map((r) => ({ id: r.cid, users: r.users })));
}

const coffee = (id: string, catalogId: string | null, name = 'x'): Item => ({ kind: 'coffee', id, data: { name, catalog_id: catalogId } });
const gone = (id: string, kind = 'coffee'): Item => ({ kind, id, data: null });

describe('popular_counts', () => {
  it('counts people', async () => {
    for (const uid of ['u1', 'u2', 'u3']) await upsert(uid, [coffee('a', 'X')], 1);
    expect(await counts()).toEqual({ X: 3 });
  });

  it('one person with two coffees counts once, until both are gone', async () => {
    await upsert('u1', [coffee('a', 'X'), coffee('b', 'X')], 1);
    expect(await counts()).toEqual({ X: 1 });
    await upsert('u1', [gone('a')], 2);
    expect(await counts()).toEqual({ X: 1 });
    await upsert('u1', [gone('b')], 3);
    expect(await counts()).toEqual({});
  });

  it('changing the catalog id moves the count', async () => {
    await upsert('u1', [coffee('a', 'X')], 1);
    await upsert('u1', [coffee('a', 'Y')], 2);
    expect(await counts()).toEqual({ Y: 1 });
  });

  it('coffees without a catalog id and wishlist items do not count', async () => {
    await upsert('u1', [{ kind: 'coffee', id: 'a', data: { name: 'x' } }, coffee('b', null), { kind: 'wishlist', id: 'w', data: { catalog_id: 'X' } }], 1);
    expect(await counts()).toEqual({});
  });

  it('a tombstone that comes back to life counts again', async () => {
    await upsert('u1', [gone('a')], 1);
    expect(await counts()).toEqual({});
    await upsert('u1', [coffee('a', 'X')], 2);
    expect(await counts()).toEqual({ X: 1 });
  });

  it('deleting an account lowers the numbers', async () => {
    await upsert('u1', [coffee('a', 'X')], 1);
    await upsert('u2', [coffee('a', 'X')], 1);
    await env.LIBRARY.prepare(LIBRARY_SQL.deleteSome).bind('u1').run();
    expect(await counts()).toEqual({ X: 1 });
  });

  it('purging tombstones changes nothing', async () => {
    await upsert('u1', [coffee('a', 'X'), coffee('b', 'Y')], 1);
    await upsert('u1', [gone('b')], 2);
    const before = await counts();
    await env.LIBRARY.prepare('DELETE FROM items WHERE deleted_at IS NOT NULL').run();
    expect(await counts()).toEqual(before);
    expect(before).toEqual({ X: 1 });
  });

  it('changing another field does not change the number', async () => {
    await upsert('u1', [coffee('a', 'X', 'one')], 1);
    await upsert('u1', [coffee('a', 'X', 'two')], 2);
    expect(await counts()).toEqual({ X: 1 });
  });

  it('always equals the real count, over 2,000 random steps (fixed seed)', async () => {
    let seed = 20261218;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)] as T;
    const uids = ['u1', 'u2', 'u3', 'u4'];
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const catalogIds = ['X', 'Y', 'Z', null];
    for (let step = 0; step < 2000; step++) {
      const items: Item[] = [];
      for (let n = 1 + Math.floor(random() * 3); n > 0; n--) {
        const kind = random() < 0.9 ? 'coffee' : 'wishlist';
        const id = pick(ids);
        if (items.some((item) => item.kind === kind && item.id === id)) continue;
        items.push({ kind, id, data: random() < 0.3 ? null : { name: 'x', catalog_id: pick(catalogIds) } });
      }
      await upsert(pick(uids), items, step + 1);
      if (random() < 0.02) {
        const uid = pick(['u1', 'u2']);
        while ((await env.LIBRARY.prepare(LIBRARY_SQL.deleteSome).bind(uid).run()).meta.changes > 0);
      }
      if (random() < 0.02) await env.LIBRARY.prepare('DELETE FROM items WHERE deleted_at IS NOT NULL').run();
      expect(await counts()).toEqual(await truth());
    }
  }, 60_000);
});
