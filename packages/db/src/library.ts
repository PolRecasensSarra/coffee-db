/**
 * The personal-library D1 (`LIBRARY`, block 21.2). Only the owner's uid,
 * taken from the token, ever reaches these statements; no admin or internal
 * route reads them (Principle 3.4), except the encrypted export (block 7).
 * Discover's Popular row reads only popular_counts (migration 0004), which holds no uid.
 */
export const LIBRARY_KINDS = ['coffee', 'purchase', 'equipment', 'recipe', 'wishlist', 'settings'] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

/**
 * Tombstones (deleted items) are kept this long, then block 7 purges the
 * rows with `deleted_at < now - TOMBSTONE_MS`. A phone whose cursor is older
 * than that may have missed a deletion, so it downloads everything again
 * (full resync, block 21). Knowing this needs no query.
 */
export const TOMBSTONE_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Discover's Popular row: a catalog coffee needs this many different
 * libraries before it is listed, so what one person keeps is never visible.
 */
export const POPULAR_MIN_USERS = 3;
/** At most this many ids are published. */
export const POPULAR_MAX = 20;

/** Items per sync request, each way (block 21.4). */
export const LIBRARY_PAGE = 500;

/**
 * The most one user writes per UTC day: items (a photo counts as one) and
 * characters of JSON. A normal library goes up in one day (a bigger one goes
 * on the next), and one account can use only a small part of the free plan's daily writes (100,000 rows, about
 * 5 per new item), shared by everybody.
 */
export const DAILY_ITEMS = 3_000;
export const DAILY_CHARS = 10_000_000;

export const LIBRARY_SQL = {
  /**
   * Counts what the user is about to write today; no row when it would pass
   * the day's maximum (then nothing is counted). Params: UTC day, uid, items,
   * chars, DAILY_ITEMS, DAILY_CHARS.
   */
  countUsage:
    'INSERT INTO sync_usage (day, uid, items, chars) VALUES (?1, ?2, ?3, ?4) ' +
    'ON CONFLICT (day, uid) DO UPDATE SET items = sync_usage.items + excluded.items, chars = sync_usage.chars + excluded.chars ' +
    'WHERE sync_usage.items + excluded.items <= ?5 AND sync_usage.chars + excluded.chars <= ?6 RETURNING items',
  /**
   * Upsert many items in one statement; last write wins per row (21.4).
   * Every row gets a stamp above anything the user has (and at least the
   * server's now), so later writes always sort after earlier ones.
   * Params: uid, JSON array of {kind, id, data (object or null)}, now.
   */
  upsertItems:
    'INSERT INTO items (uid, kind, id, data, updated_at, deleted_at) ' +
    "SELECT ?1, json_extract(j.value, '$.kind'), json_extract(j.value, '$.id'), json_extract(j.value, '$.data'), " +
    's.stamp, CASE WHEN json_extract(j.value, \'$.data\') IS NULL THEN s.stamp END ' +
    // ORDER BY … LIMIT 1 reads 1 index row; max() would read them all.
    'FROM json_each(?2) j, (SELECT max(?3, coalesce((SELECT updated_at FROM items WHERE uid = ?1 ORDER BY updated_at DESC LIMIT 1), 0) + 1) AS stamp) s ' +
    'WHERE true ' +
    'ON CONFLICT (uid, kind, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at ' +
    'RETURNING updated_at',
  /**
   * Changes after the cursor (updated_at, kind, id), leaving out the keys
   * this same request just wrote (the phone has them). Params: uid,
   * cursor updated_at, cursor kind, cursor id, JSON array of "kind|id" just
   * written, limit.
   */
  changesAfter:
    'SELECT kind, id, data, updated_at, deleted_at FROM items WHERE uid = ?1 AND (updated_at, kind, id) > (?2, ?3, ?4) ' +
    "AND (kind || '|' || id) NOT IN (SELECT value FROM json_each(?5)) ORDER BY updated_at, kind, id LIMIT ?6",
  /**
   * Catalog coffees in at least ?1 libraries, most first, then by id; at most ?2.
   * Reads only `popular_counts` (kept by triggers, migration 0004): never a library.
   */
  popular:
    'SELECT catalog_id AS id FROM popular_counts WHERE users >= ?1 ORDER BY users DESC, catalog_id LIMIT ?2',
  /** Whether the user has this coffee, not deleted. Params: uid, coffee id. */
  liveCoffee:
    "SELECT 1 AS ok FROM items WHERE uid = ?1 AND kind = 'coffee' AND id = ?2 AND deleted_at IS NULL",
  /** Deleting an account: up to 1,000 rows per statement until none is left (5.5). Params: uid. */
  deleteSome:
    'DELETE FROM items WHERE uid = ?1 AND (kind, id) IN (SELECT kind, id FROM items WHERE uid = ?1 LIMIT 1000)',
} as const;
