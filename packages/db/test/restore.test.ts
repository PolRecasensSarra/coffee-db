/** Block 7: what the export reads comes back exactly through the restore SQL. */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { EXPORT_TABLES } from '../src/index.ts';
import { CATALOG_TRIGGERS, RESTORE_TABLES, restoreStatements, sqlLiteral, type BackupRow, type RestoreDb } from '../src/restore.ts';

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
  await applyD1Migrations(env.LIBRARY, env.LIBRARY_MIGRATIONS);
});

const id = (n: number) => `0199bbbb-0000-7000-8000-${String(n).padStart(12, '0')}`;
const d1 = (db: RestoreDb) => (db === 'catalog' ? env.DB : env.LIBRARY);

/** Like the export route, without paging: the same columns and order, BLOBs as base64. */
async function dump(db: RestoreDb): Promise<Record<string, BackupRow[]>> {
  const tables: Record<string, BackupRow[]> = {};
  for (const [name, table] of Object.entries(EXPORT_TABLES)) {
    if (table.db !== db) continue;
    const rows = await d1(db)
      .prepare(table.sql)
      .bind(...table.start, 1000)
      .all<Record<string, unknown>>();
    tables[name.split('.')[1] as string] = rows.results.map((row) =>
      table.blob === undefined ? row : { ...row, [table.blob]: btoa(Array.from(new Uint8Array(row[table.blob] as number[]), (b) => String.fromCharCode(b)).join('')) },
    ) as BackupRow[];
  }
  return tables;
}

const apply = async (db: RestoreDb, statements: string[]) => {
  await d1(db).batch(statements.map((statement) => d1(db).prepare(statement)));
};

const insert = (db: RestoreDb, sql: string, ...params: unknown[]) => d1(db).prepare(sql).bind(...params).run();

async function seed() {
  const nasty = "L'Arbre ; -- \"x\" ☕ \\ \n end";
  await insert('catalog', 'INSERT INTO users (uid, created_at) VALUES (?, 1), (?, 2)', 'user-1', 'user-2');
  const roaster = 'INSERT INTO roasters (id, name, name_key, status, merged_into, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)';
  await insert('catalog', roaster, id(2), nasty, 'arbre', 'approved', null);
  // Merged into one with a higher id: it must be inserted after it.
  await insert('catalog', roaster, id(1), 'Old', 'old', 'merged', id(2));
  const coffee =
    'INSERT INTO coffees (id, name, roaster_id, sca_score, composition, created_by, created_via, created_at, updated_at, status, merged_into, name_key, dedupe_key, description) ' +
    "VALUES (?1, ?2, ?3, ?4, 'singleOrigin', 'user-1', 'app', 1, 1, ?5, ?6, ?2, ?3 || '|' || ?2, ?7)";
  await insert('catalog', coffee, id(11), 'b', id(2), 86.5, 'approved', null, 'with a \0 inside');
  await insert('catalog', coffee, id(10), 'a', id(2), 85, 'merged', id(11), null);
  await insert('catalog', "INSERT INTO coffee_origins (coffee_id, position, country_code) VALUES (?, 0, 'ET')", id(11));
  await insert('catalog', "INSERT INTO coffee_packages (coffee_id, position, form) VALUES (?, 0, 'wholeBean')", id(11));
  await insert('catalog', "INSERT INTO barcodes (barcode, coffee_id) VALUES ('8412345678905', ?)", id(11));
  // The biggest photo the table takes: every byte value, far over one statement.
  const photo = Uint8Array.from({ length: 122_880 }, (_, i) => (i * 7 + (i >> 8)) % 256);
  await insert('catalog', "INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'front', ?)", id(11), photo);
  await insert('catalog', "INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, 'back', ?)", id(11), new Uint8Array([0, 39, 255]));
  const long = JSON.stringify({ text: "ñ😀'".repeat(15_000) });
  await insert('catalog', "INSERT INTO audit_log (id, admin_uid, action, after, created_at) VALUES (?, 'admin', 'edit', ?, 1)", id(20), long);
  await insert('catalog', "INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', '{\"enabled\":false}', 1)");
  await insert('library', "INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('user-1', 'coffee', 'c1', ?, 1)", JSON.stringify({ note: nasty }));
  await insert('library', "INSERT INTO items (uid, kind, id, deleted_at, updated_at) VALUES ('user-1', 'coffee', 'c2', 5, 5)");
  await insert('library', "INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('user-2', 'coffee', 'c3', ?, 2)", JSON.stringify({ catalog_id: 'cat-1' }));
}

/** What a restored catalog looks like: the same rows, with writing closed. */
const lockedDown = (tables: Record<string, BackupRow[]>) => ({
  ...tables,
  settings: [
    ...(tables.settings ?? []).filter((row) => row.key !== 'lockdown'),
    { key: 'lockdown', value: '{"enabled":true}', updated_at: expect.any(Number) as number },
  ],
});

const catalogTriggers = async () => {
  const { results } = await env.DB.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all<{ name: string; sql: string }>();
  return Object.fromEntries(results.map((row) => [row.name, row.sql]));
};

describe('restore', () => {
  it('knows every trigger of the catalog, with the text of its migration', async () => {
    expect(await catalogTriggers()).toEqual(CATALOG_TRIGGERS);
  });

  it('covers every exported table', () => {
    for (const db of ['catalog', 'library'] as const) {
      const exported = Object.keys(EXPORT_TABLES)
        .filter((name) => name.startsWith(`${db}.`))
        .map((name) => name.split('.')[1])
        .sort();
      expect([...RESTORE_TABLES[db]].sort()).toEqual(exported);
    }
  });

  it('puts back exactly what was exported, over a database that changed', async () => {
    await seed();
    const before = { catalog: await dump('catalog'), library: await dump('library') };
    await insert('catalog', 'DELETE FROM coffees WHERE id = ?', id(10));
    await insert('catalog', "INSERT INTO users (uid, created_at) VALUES ('later', 9)");
    await insert('library', 'DELETE FROM items');

    for (const db of ['catalog', 'library'] as const) {
      const statements = restoreStatements(db, before[db]);
      expect(Math.max(...statements.map((s) => new TextEncoder().encode(s).length))).toBeLessThan(100_000);
      await apply(db, statements);
      expect(await dump(db)).toEqual(db === 'catalog' ? lockedDown(before[db]) : before[db]);
    }
    // popular_counts is not in the backup: the triggers rebuild it from items.
    expect((await env.LIBRARY.prepare('SELECT catalog_id, users FROM popular_counts').all()).results).toEqual([{ catalog_id: 'cat-1', users: 1 }]);
  });

  it('puts back a row older than a trigger, and leaves the trigger working', async () => {
    const long = 'x'.repeat(361);
    for (const name of Object.keys(CATALOG_TRIGGERS)) await insert('catalog', `DROP TRIGGER ${name}`);
    await insert('catalog', 'UPDATE coffees SET description = ? WHERE id = ?', long, id(11));
    for (const sql of Object.values(CATALOG_TRIGGERS)) await insert('catalog', sql);
    const before = await dump('catalog');

    await apply('catalog', restoreStatements('catalog', before));
    expect(await dump('catalog')).toEqual(lockedDown(before));
    expect((await env.DB.prepare('SELECT description FROM coffees WHERE id = ?').bind(id(11)).first())?.description).toBe(long);
    expect(await catalogTriggers()).toEqual(CATALOG_TRIGGERS);
    await expect(insert('catalog', 'UPDATE coffees SET description = ? WHERE id = ?', 'x'.repeat(301), id(11))).rejects.toThrow('description <= 300');
    const copy =
      'INSERT INTO coffees (id, name, roaster_id, composition, created_via, created_at, updated_at, status, name_key, dedupe_key, description) ' +
      "VALUES (?, 'c', ?, 'singleOrigin', 'import', 1, 1, 'approved', 'c', 'c', ?)";
    await expect(insert('catalog', copy, id(12), id(2), 'x'.repeat(301))).rejects.toThrow('description <= 300');
  });

  it('leaves writing closed when the backup has no lockdown row', async () => {
    const before = { ...(await dump('catalog')), settings: [] };
    await apply('catalog', restoreStatements('catalog', before));
    expect((await dump('catalog')).settings).toEqual(lockedDown(before).settings);
  });

  it('refuses a backup that would empty a table, odd columns and odd numbers', () => {
    expect(() => restoreStatements('library', { meta: [] })).toThrow('no table items');
    expect(() => restoreStatements('library', { meta: [{ 'key) --': 1 }], items: [] })).toThrow('column');
    expect(() => restoreStatements('library', { meta: [{ value: `\0${'x'.repeat(30_000)}` }], items: [] })).toThrow('NUL');
    expect(() => sqlLiteral(Number.NaN)).toThrow('number');
    expect(sqlLiteral("a'b")).toBe("'a''b'");
  });
});
