/**
 * The cron and the background jobs (block 7): what is waiting, the daily
 * cleanup and the alerts. Same rules as the rest of packages/db (placeholders,
 * LIMIT, an index for every read).
 */
export const JOBS_QUERIES = {
  /**
   * What the cron reads on every run: 3 rows. Three key lookups, because D1
   * counts `key IN (…)` as two rows read per key.
   */
  cronState:
    "SELECT key, value FROM meta WHERE key = 'last_change_at' " +
    "UNION ALL SELECT key, value FROM meta WHERE key = 'last_publish_at' " +
    "UNION ALL SELECT key, value FROM meta WHERE key = 'cron' LIMIT 3",
  /** "Publish now" from the panel. */
  publishRequested: "SELECT updated_at FROM settings WHERE key = 'publish_requested' LIMIT 1",
  /** Is there any notice not sent yet? */
  hasPendingEvents: 'SELECT 1 AS found FROM events WHERE notified_at IS NULL AND created_at >= 0 LIMIT 1',
  /** Several `meta` rows by key. Param: JSON array of keys (≤ 20). */
  stateKeys: 'SELECT key, value, updated_at FROM meta WHERE key IN (SELECT value FROM json_each(?)) LIMIT 20',
  /**
   * Coffees rejected long ago, with no coffee merged into them. Param: rejected
   * before.
   */
  oldRejected:
    "SELECT c.id, c.roaster_id FROM coffees c WHERE c.status = 'rejected' AND c.updated_at < ?1 " +
    'AND NOT EXISTS (SELECT 1 FROM coffees m WHERE m.merged_into = c.id) ORDER BY c.updated_at LIMIT 100',
} as const;

export const JOBS_WRITES = {
  /*
   * Deleting old rejected coffees: these run in this order in one batch(), the
   * counters first (they read the rows that are about to go).
   * Param ?1: JSON array of coffee ids; ?2: now.
   */
  uncountRejected:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'rejected'), 0), updated_at = ?2 " +
    "WHERE key = 'coffees.rejected'",
  /** Open reports leave with their coffee. */
  uncountReports:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM reports WHERE coffee_id IN (SELECT value FROM json_each(?1)) AND status = 'open'), 0), updated_at = ?2 " +
    "WHERE key = 'reports.open'",
  /** And the open changes proposed to them. */
  uncountSuggestions:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM suggestions WHERE coffee_id IN (SELECT value FROM json_each(?1)) AND status = 'open'), 0), updated_at = ?2 " +
    "WHERE key = 'suggestions.open'",
  /** Param: JSON array of coffee ids. `updated_at` stays: nothing published changes. */
  uncountRoasterCoffees:
    'UPDATE roasters SET coffee_count = max(coffee_count - (SELECT count(*) FROM coffees c WHERE c.roaster_id = roasters.id ' +
    "AND c.id IN (SELECT value FROM json_each(?1)) AND c.status = 'rejected'), 0) " +
    'WHERE id IN (SELECT roaster_id FROM coffees WHERE id IN (SELECT value FROM json_each(?1)))',
  /** Origins, packages, barcodes, photos, reports, suggestions and events go with them (cascade). Param: ids. */
  deleteCoffees: "DELETE FROM coffees WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'rejected'",
  /** Param ?1: JSON array of roaster ids; ?2: now. Before deleteOrphanPendingRoasters. */
  uncountOrphanRoasters:
    'UPDATE stats SET value = max(value - (SELECT count(*) FROM roasters r WHERE r.id IN (SELECT value FROM json_each(?1)) ' +
    "AND r.status = 'pending' AND NOT EXISTS (SELECT 1 FROM coffees c WHERE c.roaster_id = r.id) " +
    'AND NOT EXISTS (SELECT 1 FROM roasters m WHERE m.merged_into = r.id)), 0), updated_at = ?2 ' +
    "WHERE key = 'roasters.pending'",
  /** Param: JSON array of roaster ids. */
  deleteOrphanPendingRoasters:
    "DELETE FROM roasters WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'pending' " +
    'AND NOT EXISTS (SELECT 1 FROM coffees c WHERE c.roaster_id = roasters.id) ' +
    'AND NOT EXISTS (SELECT 1 FROM roasters m WHERE m.merged_into = roasters.id)',
  /** Audit rows older than 2 years. Param: created before. */
  trimAudit: 'DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE created_at < ?1 LIMIT 1000)',
  /** Notices sent long ago. Param: sent before. */
  trimNotifiedEvents:
    'DELETE FROM events WHERE id IN (SELECT id FROM events WHERE notified_at IS NOT NULL AND notified_at < ?1 LIMIT 1000)',
  /** Old daily submission counters. Params: 'submissions.', first day key to keep. */
  trimSubmissionStats: 'DELETE FROM stats WHERE key IN (SELECT key FROM stats WHERE key >= ?1 AND key < ?2 LIMIT 1000)',
  /**
   * Alerts are `events` rows `alert.<code>`, at most one of each per UTC day
   * (`meta.alerts` = {code: day}). Params: JSON [{id, code}], now, day.
   * Run insertAlerts then markAlerts in the same batch().
   */
  insertAlerts:
    "INSERT INTO events (id, type, created_at) SELECT json_extract(j.value, '$.id'), 'alert.' || json_extract(j.value, '$.code'), ?2 " +
    "FROM json_each(?1) j WHERE NOT EXISTS (SELECT 1 FROM meta WHERE key = 'alerts' " +
    "AND json_extract(meta.value, '$.' || json_extract(j.value, '$.code')) = ?3)",
  /**
   * The daily summary notice (block 8): only while the counters say something
   * waits for review, at most one per UTC day (`meta.alerts.digest`, marked
   * with markAlerts in the same batch()). Params: id, now, day.
   */
  insertDigest:
    "INSERT INTO events (id, type, created_at) SELECT ?1, 'digest.daily', ?2 " +
    "WHERE (EXISTS (SELECT 1 FROM stats WHERE key = 'coffees.pending' AND value > 0) " +
    "OR EXISTS (SELECT 1 FROM stats WHERE key = 'reports.open' AND value > 0)) " +
    "AND NOT EXISTS (SELECT 1 FROM meta WHERE key = 'alerts' AND json_extract(meta.value, '$.digest') = ?3)",
  /** Notices nobody could send in time are given up. Params: created before, now. */
  expireEvents:
    'UPDATE events SET notified_at = ?2 WHERE id IN (SELECT id FROM events WHERE notified_at IS NULL AND created_at < ?1 LIMIT 1000)',
  /** Params: JSON {code: day}, now. */
  markAlerts:
    "INSERT INTO meta (key, value, updated_at) VALUES ('alerts', ?1, ?2) " +
    'ON CONFLICT (key) DO UPDATE SET value = json_patch(meta.value, excluded.value), updated_at = excluded.updated_at',
} as const;

/** Library tombstones past their time (`TOMBSTONE_MS`). Param: deleted before. */
export const LIBRARY_PURGE_TOMBSTONES =
  'DELETE FROM items WHERE (uid, kind, id) IN (SELECT uid, kind, id FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?1 LIMIT 1000)';

/** Daily usage of days that are over (`sync_usage`). Param: the current UTC day. */
export const LIBRARY_PURGE_USAGE =
  'DELETE FROM sync_usage WHERE (day, uid) IN (SELECT day, uid FROM sync_usage WHERE day < ?1 LIMIT 1000)';

/** The closed list of alerts (block 7). */
export const ALERT_CODES = [
  'quota',
  'publish_stuck',
  'dispatch_failed',
  'publish_conflict',
  'files_80',
  'catalog_size',
  'backup_failed',
  'backup_history',
  'reconcile_blocked',
  'auth_hashes_missing',
  'signup_spike',
  'notify_failed',
] as const;
export type AlertCode = (typeof ALERT_CODES)[number];
