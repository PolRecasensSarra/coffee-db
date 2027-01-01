/** Migration 0019 over data from before it: when each user last sent a coffee or a proposed change. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

const ID = '0019_users_last_sent.sql';

const id = (n: number) => `0199dddd-0000-7000-8000-${String(n).padStart(12, '0')}`;
const run = (sql: string) => env.DB.prepare(sql).run();

it('takes the newest of the last coffee and the last proposed change', async () => {
  const at = env.CATALOG_MIGRATIONS.findIndex((migration) => migration.name === ID);
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS.slice(0, at));
  await run("INSERT INTO users (uid, created_at, last_submit_at) VALUES ('both', 1, 50), ('coffee', 1, 70), ('change', 1, NULL), ('nothing', 1, NULL)");
  await run(`INSERT INTO roasters (id, name, name_key, status, created_at, updated_at) VALUES ('${id(1)}', 'R', 'r', 'approved', 1, 1)`);
  await run(
    `INSERT INTO coffees (id, name, roaster_id, composition, status, created_via, created_at, updated_at, name_key, dedupe_key) VALUES ('${id(2)}', 'C', '${id(1)}', 'singleOrigin', 'approved', 'app', 1, 1, 'c', '${id(1)}|c')`,
  );
  const change = (n: number, uid: string, sent: number) =>
    run(
      `INSERT INTO suggestions (id, coffee_id, created_by, changes, base, status, created_at, updated_at) VALUES ('${id(n)}', '${id(2)}', '${uid}', '{}', '{}', 'applied', ${sent}, 99)`,
    );
  await change(3, 'both', 40);
  await change(4, 'both', 60);
  await change(5, 'change', 30);

  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  const { results } = await env.DB.prepare('SELECT uid, last_sent_at FROM users ORDER BY uid').all();
  expect(results).toEqual([
    { uid: 'both', last_sent_at: 60 },
    { uid: 'change', last_sent_at: 30 },
    { uid: 'coffee', last_sent_at: 70 },
    { uid: 'nothing', last_sent_at: null },
  ]);
});
