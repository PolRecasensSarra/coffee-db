/** Migration 0017 over data from before it: codes of deleted coffees, and roasters left pending. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

const ID = '0017_free_deleted.sql';

const id = (n: number) => `0199cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const STUCK = id(1);
const WAITING = id(2);

const run = (sql: string) => env.DB.prepare(sql).run();
const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;

it('frees the codes of deleted coffees and approves the roasters with an approved coffee', async () => {
  const at = env.CATALOG_MIGRATIONS.findIndex((migration) => migration.name === ID);
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS.slice(0, at));
  for (const roaster of [STUCK, WAITING]) {
    await run(`INSERT INTO roasters (id, name, name_key, status, created_at, updated_at) VALUES ('${roaster}', 'R', '${roaster}', 'pending', 1, 1)`);
  }
  for (const [coffee, roaster, status] of [[id(3), STUCK, 'approved'], [id(4), STUCK, 'deleted'], [id(5), WAITING, 'pending']]) {
    await run(
      `INSERT INTO coffees (id, name, roaster_id, composition, status, created_via, created_at, updated_at, name_key, dedupe_key) VALUES ('${coffee}', 'C', '${roaster}', 'singleOrigin', '${status}', 'app', 1, 1, '${coffee}', '${roaster}|${coffee}')`,
    );
  }
  await run(`INSERT INTO barcodes (barcode, coffee_id) VALUES ('96385074', '${id(3)}'), ('4006381333931', '${id(4)}')`);
  await run("INSERT INTO meta (key, value, updated_at) VALUES ('last_change_at', '1', 1) ON CONFLICT (key) DO UPDATE SET value = '1'");

  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  expect(await all('SELECT coffee_id FROM barcodes')).toEqual([{ coffee_id: id(3) }]);
  expect(await all('SELECT id, status, updated_at > 1 AS moved FROM roasters ORDER BY id')).toEqual([
    { id: STUCK, status: 'approved', moved: 1 },
    { id: WAITING, status: 'pending', moved: 0 },
  ]);
  const [change] = await all("SELECT value FROM meta WHERE key = 'last_change_at'");
  expect(String(change?.value)).toMatch(/^\d{13}$/);
});
