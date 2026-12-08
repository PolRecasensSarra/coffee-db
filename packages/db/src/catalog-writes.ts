/**
 * The writes on the catalog D1, next to the reads of catalog-queries.ts. A
 * test runs EXPLAIN QUERY PLAN on every entry too: an UPDATE or DELETE that
 * walked the whole table would cost as much as a read without an index.
 */
export const CATALOG_WRITES = {
  /**
   * The first request that needs the user creates the row (plan 4.5). On a
   * race the second INSERT turns into a no-op update, so it still returns
   * the row: one statement in every case.
   */
  createUser:
    'INSERT INTO users (uid, created_at) VALUES (?, ?) ON CONFLICT (uid) DO UPDATE SET uid = excluded.uid RETURNING *',
  /** Inside a batch, before a row that points at the user. */
  ensureUser: 'INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, ?)',
  /**
   * PATCH /v1/me. A null leaves the value as it was; the accepted terms
   * version never goes back.
   * Params: uid, created_at, notify, terms (null = unchanged).
   */
  updateProfile:
    'INSERT INTO users (uid, created_at, notify_by_email, accepted_terms_version) VALUES (?1, ?2, coalesce(?3, 1), ?4) ' +
    'ON CONFLICT (uid) DO UPDATE SET notify_by_email = coalesce(?3, notify_by_email), ' +
    'accepted_terms_version = CASE WHEN ?4 IS NULL THEN accepted_terms_version ' +
    'ELSE max(coalesce(accepted_terms_version, 0), ?4) END RETURNING *',
  /** One-click unsubscribe (block 8): never creates a user. */
  unsubscribe: 'UPDATE users SET notify_by_email = 0 WHERE uid = ?',
  insertReport:
    'INSERT INTO reports (id, coffee_id, reason, text, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  /** Counters (Principle 1, rule 8), in the same batch as the change. Params: key, delta, now. */
  bumpStat:
    'INSERT INTO stats (key, value, updated_at) VALUES (?, max(?, 0), ?) ' +
    'ON CONFLICT (key) DO UPDATE SET value = stats.value + ?2, updated_at = excluded.updated_at',
  /** Admin: lockdown on or off (Principle 2). Params: key, JSON value, now. */
  putSetting:
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ' +
    'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
} as const;

export type CatalogWrite = keyof typeof CATALOG_WRITES;
