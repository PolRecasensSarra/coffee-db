/**
 * What the GitHub Actions read and write through `/v1/internal/*` (block
 * 5.7): publication, notices, backups and account clean-up. Same rules as
 * the rest of packages/db (placeholders, LIMIT, an index for every read).
 */
export const INTERNAL_QUERIES = {
  /** Publication: coffees changed after the cursor. Params: after updated_at, after id, until (excluded), limit. */
  changedCoffees: 'SELECT * FROM coffees WHERE (updated_at, id) > (?, ?) AND updated_at < ? ORDER BY updated_at, id LIMIT ?',
  /** Params: after updated_at, after id, until (excluded), limit. */
  changedRoasters: 'SELECT * FROM roasters WHERE (updated_at, id) > (?, ?) AND updated_at < ? ORDER BY updated_at, id LIMIT ?',
  /** The parts of a page of coffees. Param: JSON array of ids (≤ 200). */
  originsOf: 'SELECT * FROM coffee_origins WHERE coffee_id IN (SELECT value FROM json_each(?)) ORDER BY coffee_id, position LIMIT 2000',
  packagesOf: 'SELECT * FROM coffee_packages WHERE coffee_id IN (SELECT value FROM json_each(?)) ORDER BY coffee_id, position LIMIT 2000',
  barcodesOf: 'SELECT barcode, coffee_id FROM barcodes WHERE coffee_id IN (SELECT value FROM json_each(?)) LIMIT 2000',
  /** Pending photos to re-encode. Param: JSON array of coffee ids (≤ 10). */
  pendingPhotosOf: 'SELECT coffee_id, side, webp FROM pending_photos WHERE coffee_id IN (SELECT value FROM json_each(?)) LIMIT 20',
  /**
   * Notices not sent yet, oldest first (block 8), with what the email needs:
   * the coffee as it is now, its author and, for the daily summary, the three
   * counters. Names are cut here. Params: after created_at, after id, limit.
   */
  pendingNotices:
    'SELECT e.id, e.type, e.coffee_id, e.uid, e.created_at, ' +
    'substr(c.name, 1, 80) AS coffeeName, substr(r.name, 1, 80) AS roasterName, c.status AS status, m.status AS mergedIntoStatus, ' +
    "CASE WHEN e.type = 'coffee_submitted' THEN e.uid ELSE c.created_by END AS author, u.notify_by_email AS notify, " +
    'json_array_length(c.possible_duplicates) AS duplicates, p.value AS pendingCoffees, o.value AS openReports, s.value AS openSuggestions, ' +
    'c.reject_reason AS rejectReason, substr(c.reject_note, 1, 200) AS rejectNote ' +
    'FROM events e ' +
    'LEFT JOIN coffees c ON c.id = e.coffee_id ' +
    'LEFT JOIN roasters r ON r.id = c.roaster_id ' +
    'LEFT JOIN coffees m ON m.id = c.merged_into ' +
    "LEFT JOIN users u ON u.uid = CASE WHEN e.type = 'coffee_submitted' THEN e.uid ELSE c.created_by END " +
    "LEFT JOIN stats p ON p.key = CASE WHEN e.type = 'digest.daily' THEN 'coffees.pending' END " +
    "LEFT JOIN stats o ON o.key = CASE WHEN e.type = 'digest.daily' THEN 'reports.open' END " +
    "LEFT JOIN stats s ON s.key = CASE WHEN e.type = 'digest.daily' THEN 'suggestions.open' END " +
    'WHERE e.notified_at IS NULL AND (e.created_at, e.id) > (?, ?) ORDER BY e.created_at, e.id LIMIT ?',
  /**
   * Roasters deleted for good since the last publication: they leave no row in
   * `changes`, so the audit log says so.
   */
  deletedRoasters:
    "SELECT roaster_id FROM audit_log WHERE action = 'roaster_delete' " +
    "AND created_at >= COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'last_publish_at'), 0) LIMIT 1000",
  /** The same for coffees deleted forever, one by one. */
  erasedCoffees:
    "SELECT coffee_id FROM audit_log WHERE action = 'coffee_erase' " +
    "AND created_at >= COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'last_publish_at'), 0) LIMIT 1000",
  metaByKey: 'SELECT key, value, updated_at FROM meta WHERE key = ? LIMIT 1',
} as const;

export const INTERNAL_WRITES = {
  /**
   * Slugs of the coffees just published (they never change `updated_at`, or
   * the next publication would see them again). Param: JSON [{id, slug}].
   */
  setSlugs:
    "UPDATE coffees SET slug = json_extract(j.value, '$.slug') FROM json_each(?1) j WHERE coffees.id = json_extract(j.value, '$.id')",
  /** Photos already re-encoded and published. Param: JSON [{id, side}]. */
  deletePublishedPhotos:
    'DELETE FROM pending_photos WHERE (coffee_id, side) IN ' +
    "(SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.side') FROM json_each(?1) j)",
  /** Params: key, value, now. */
  putMeta:
    'INSERT INTO meta (key, value, updated_at) VALUES (?1, ?2, ?3) ' +
    'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  /** "Publish now" is done if it was asked before this publication started. Param: started at. */
  clearPublishRequest: "DELETE FROM settings WHERE key = 'publish_requested' AND updated_at <= ?1",
  /** Params: JSON array of event ids, now. */
  ackEvents: 'UPDATE events SET notified_at = ?2 WHERE id IN (SELECT value FROM json_each(?1)) AND notified_at IS NULL',
  /** Accounts deleted outside the app (block 7.3): same as DELETE /v1/me in D1. Param: JSON array of uids. */
  deleteUsers: 'DELETE FROM users WHERE uid IN (SELECT value FROM json_each(?1))',
} as const;

/** Library rows of several deleted accounts, up to 1,000 per statement. Param: JSON array of uids. */
export const LIBRARY_DELETE_MANY =
  'DELETE FROM items WHERE (uid, kind, id) IN (SELECT uid, kind, id FROM items WHERE uid IN (SELECT value FROM json_each(?1)) LIMIT 1000)';

export interface ExportTable {
  db: 'catalog' | 'library';
  /** Params: the key columns of the last row (cursor), then the limit. */
  sql: string;
  /** Key columns, in order: the cursor is their values in the last row. */
  keys: readonly string[];
  /** Cursor of the first page. */
  start: readonly (string | number)[];
  /** Rows per page (photos are big). */
  page: number;
  /** A BLOB column sent as base64. */
  blob?: string;
}

/**
 * Every table the daily backup copies (block 7.3), paged by primary key.
 * Static text per table: a request only picks one by name.
 * library.popular_counts is not copied: the triggers of migration library/0004 rebuild it when items is restored.
 * library.sync_usage is not copied: it only counts today's uploads (migration library/0005).
 */
export const EXPORT_TABLES: Record<string, ExportTable> = {
  'catalog.meta': { db: 'catalog', sql: 'SELECT * FROM meta WHERE key > ?1 ORDER BY key LIMIT ?2', keys: ['key'], start: [''], page: 500 },
  'catalog.users': { db: 'catalog', sql: 'SELECT * FROM users WHERE uid > ?1 ORDER BY uid LIMIT ?2', keys: ['uid'], start: [''], page: 500 },
  'catalog.roasters': { db: 'catalog', sql: 'SELECT * FROM roasters WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.coffees': { db: 'catalog', sql: 'SELECT * FROM coffees WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.coffee_origins': {
    db: 'catalog',
    sql: 'SELECT * FROM coffee_origins WHERE (coffee_id, position) > (?1, ?2) ORDER BY coffee_id, position LIMIT ?3',
    keys: ['coffee_id', 'position'],
    start: ['', -1],
    page: 500,
  },
  'catalog.coffee_packages': {
    db: 'catalog',
    sql: 'SELECT * FROM coffee_packages WHERE (coffee_id, position) > (?1, ?2) ORDER BY coffee_id, position LIMIT ?3',
    keys: ['coffee_id', 'position'],
    start: ['', -1],
    page: 500,
  },
  'catalog.barcodes': { db: 'catalog', sql: 'SELECT * FROM barcodes WHERE barcode > ?1 ORDER BY barcode LIMIT ?2', keys: ['barcode'], start: [''], page: 500 },
  'catalog.not_duplicates': {
    db: 'catalog',
    sql: 'SELECT * FROM not_duplicates WHERE (first_id, second_id) > (?1, ?2) ORDER BY first_id, second_id LIMIT ?3',
    keys: ['first_id', 'second_id'],
    start: ['', ''],
    page: 500,
  },
  'catalog.pending_photos': {
    db: 'catalog',
    sql: 'SELECT * FROM pending_photos WHERE (coffee_id, side) > (?1, ?2) ORDER BY coffee_id, side LIMIT ?3',
    keys: ['coffee_id', 'side'],
    start: ['', ''],
    page: 10,
    blob: 'webp',
  },
  'catalog.audit_log': { db: 'catalog', sql: 'SELECT * FROM audit_log WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.reports': { db: 'catalog', sql: 'SELECT * FROM reports WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.suggestions': { db: 'catalog', sql: 'SELECT * FROM suggestions WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.events': { db: 'catalog', sql: 'SELECT * FROM events WHERE id > ?1 ORDER BY id LIMIT ?2', keys: ['id'], start: [''], page: 500 },
  'catalog.stats': { db: 'catalog', sql: 'SELECT * FROM stats WHERE key > ?1 ORDER BY key LIMIT ?2', keys: ['key'], start: [''], page: 500 },
  'catalog.settings': { db: 'catalog', sql: 'SELECT * FROM settings WHERE key > ?1 ORDER BY key LIMIT ?2', keys: ['key'], start: [''], page: 500 },
  'library.meta': { db: 'library', sql: 'SELECT * FROM meta WHERE key > ?1 ORDER BY key LIMIT ?2', keys: ['key'], start: [''], page: 500 },
  'library.items': {
    db: 'library',
    sql: 'SELECT * FROM items WHERE (uid, kind, id) > (?1, ?2, ?3) ORDER BY uid, kind, id LIMIT ?4',
    keys: ['uid', 'kind', 'id'],
    start: ['', '', ''],
    page: 500,
  },
};
