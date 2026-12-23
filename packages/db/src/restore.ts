/**
 * The SQL that puts a backup back into D1 (block 7). `wrangler d1 execute
 * --file` takes no parameters, so every value is written as a literal here:
 * quotes doubled, BLOBs and texts with a NUL as hex. D1 refuses statements
 * over 100 KB, so long values travel in pieces through a staging table.
 */

export type RestoreDb = 'catalog' | 'library';

/** Parents before children: rows are inserted in this order and deleted backwards. */
export const RESTORE_TABLES: Record<RestoreDb, readonly string[]> = {
  catalog: [
    'meta',
    'users',
    'roasters',
    'coffees',
    'coffee_origins',
    'coffee_packages',
    'barcodes',
    'not_duplicates',
    'pending_photos',
    'reports',
    'suggestions',
    'events',
    'audit_log',
    'stats',
    'settings',
  ],
  library: ['meta', 'items'],
};

/**
 * Triggers of the catalog, exactly as the migrations create them. A rule newer
 * than the data would refuse an old row, and with it the whole restore, so they
 * are dropped first and created again at the end. The library's `popular_*`
 * stay: they rebuild `popular_counts` from the rows.
 */
export const CATALOG_TRIGGERS: Readonly<Record<string, string>> = {
  coffees_description_max_insert: `CREATE TRIGGER coffees_description_max_insert
BEFORE INSERT ON coffees
WHEN length(NEW.description) > 300
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: description <= 300');
END`,
  coffees_description_max_update: `CREATE TRIGGER coffees_description_max_update
BEFORE UPDATE OF description ON coffees
WHEN length(NEW.description) > 300
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: description <= 300');
END`,
};

/** Nobody writes until the restored data has been checked. */
const LOCKDOWN_ON =
  `INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', '{"enabled":true}', CAST(unixepoch('subsec') * 1000 AS INTEGER)) ` +
  'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at';

export type BackupRow = Record<string, string | number | null>;

/** BLOB columns, sent as base64 by the export route. */
const BLOBS: Record<string, string> = { pending_photos: 'webp' };
/** Columns that point at a row of the same table. */
const SELF_REFERENCES: Record<string, string> = { roasters: 'merged_into', coffees: 'merged_into' };

/** Longest literal written inside a statement; longer values go in pieces. */
const INLINE = 20_000;
const PIECE = 30_000;
/** Rows are joined into one INSERT up to this size. */
const STATEMENT = 60_000;

const STAGING = '_restore_chunks';

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
const hexOf = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

function column(name: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Unexpected column name in the backup');
  return name;
}

export function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Unexpected number in the backup');
    return String(value);
  }
  return value.includes('\0') ? `CAST(X'${hexOf(new TextEncoder().encode(value))}' AS TEXT)` : quote(value);
}

/** Splits without cutting an emoji in half. */
function pieces(text: string, size: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + size, text.length);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** A row pointed at by `column` of the same table must be inserted first. */
function parentsFirst(rows: readonly BackupRow[], parent: string): BackupRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const done = new Set<BackupRow>();
  const sorted: BackupRow[] = [];
  const add = (row: BackupRow) => {
    if (done.has(row)) return;
    done.add(row);
    const before = byId.get(row[parent] ?? null);
    if (before !== undefined) add(before);
    sorted.push(row);
  };
  rows.forEach(add);
  return sorted;
}

/**
 * Statements that leave the database with exactly the rows of the backup,
 * except that the catalog ends with `lockdown` on.
 * A table missing from the backup is an error: it would end up empty.
 */
export function restoreStatements(db: RestoreDb, tables: Readonly<Record<string, readonly BackupRow[]>>): string[] {
  const order = RESTORE_TABLES[db];
  for (const table of order) if (tables[table] === undefined) throw new Error(`The backup has no table ${table}`);
  const triggers = db === 'catalog' ? CATALOG_TRIGGERS : {};
  const statements = [
    ...Object.keys(triggers).map((name) => `DROP TRIGGER IF EXISTS ${name}`),
    'PRAGMA defer_foreign_keys = true',
    `CREATE TABLE IF NOT EXISTS ${STAGING} (n INTEGER NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL)`,
    `DELETE FROM ${STAGING}`,
    ...[...order].reverse().map((table) => `DELETE FROM ${table}`),
  ];
  let staged = 0;

  for (const table of order) {
    const parent = SELF_REFERENCES[table];
    const rows = parent === undefined ? (tables[table] as readonly BackupRow[]) : parentsFirst(tables[table] as readonly BackupRow[], parent);
    let head = '';
    let values: string[] = [];
    let length = 0;
    const flush = () => {
      if (values.length > 0) statements.push(`${head}${values.join(', ')}`);
      values = [];
      length = 0;
    };
    for (const row of rows) {
      const names = Object.keys(row).map(column);
      const next = `INSERT INTO ${table} (${names.join(', ')}) VALUES `;
      const literals = names.map((name) => {
        const value = row[name] ?? null;
        const blob = BLOBS[table] === name && typeof value === 'string';
        const text = blob ? hexOf(Uint8Array.from(atob(value as string), (c) => c.charCodeAt(0))) : value;
        if (typeof text !== 'string' || text.length <= INLINE) return blob ? `X'${text}'` : sqlLiteral(text);
        if (!blob && text.includes('\0')) throw new Error(`A long text with a NUL in ${table}.${name}`);
        flush();
        const n = ++staged;
        pieces(text, PIECE).forEach((piece, part) => statements.push(`INSERT INTO ${STAGING} VALUES (${n}, ${part}, ${quote(piece)})`));
        const whole = `(SELECT group_concat(data, '' ORDER BY part) FROM ${STAGING} WHERE n = ${n})`;
        return blob ? `unhex(${whole})` : whole;
      });
      const tuple = `(${literals.join(', ')})`;
      if (next !== head || length + tuple.length > STATEMENT) flush();
      head = next;
      values.push(tuple);
      length += tuple.length;
    }
    flush();
  }
  if (db === 'catalog') statements.push(LOCKDOWN_ON);
  statements.push(`DROP TABLE ${STAGING}`, ...Object.values(triggers));
  return statements;
}

export const restoreSql = (statements: readonly string[]) => statements.map((statement) => `${statement};\n`).join('');
