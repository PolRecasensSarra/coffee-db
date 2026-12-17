/**
 * The reads the plan defines on the catalog D1 (plan 4.8), one per index.
 * Routes use these, so the test that runs EXPLAIN QUERY PLAN on every entry
 * proves none of them walks a whole table (Principle 1, rule 7). A new read
 * goes here first, with its index in a migration.
 */
export const CATALOG_QUERIES = {
  /**
   * My submissions changed after the cursor (author / app). The cursor is
   * (updated_at, id) of the last row seen, so a page never repeats or skips
   * rows that share a timestamp (plan 4.8).
   */
  mySubmissions:
    'SELECT id, name, status, merged_into, updated_at FROM coffees WHERE created_by = ? AND (updated_at, id) > (?, ?) ORDER BY updated_at, id LIMIT ?',
  /** Exact duplicate by barcode, or a scan from the app. */
  barcode:
    'SELECT b.coffee_id, c.status FROM barcodes b JOIN coffees c ON c.id = b.coffee_id WHERE b.barcode = ? LIMIT 1',
  /** Exact duplicate by roaster + name among active coffees. */
  exactDuplicate:
    "SELECT id, name, status FROM coffees WHERE dedupe_key = ? AND status IN ('pending', 'approved') LIMIT 1",
  /** Similar candidates of the same roaster. */
  sameRoasterCandidates:
    "SELECT id, name, name_key, status, (SELECT group_concat(o.country_code || ':' || coalesce(o.process, ''), ',') FROM coffee_origins o WHERE o.coffee_id = coffees.id) AS components FROM coffees WHERE roaster_id = ? AND status IN ('pending', 'approved') LIMIT 200",
  /** Roasters whose name starts like the one typed. */
  similarRoasters:
    'SELECT id, name, name_key, status FROM roasters WHERE name_key >= ? AND name_key < ? ORDER BY name_key LIMIT ?',
  /** Admin queue: oldest pending first. */
  pendingQueue:
    "SELECT id, name, roaster_id, created_at FROM coffees WHERE status = 'pending' AND created_at >= ? ORDER BY created_at LIMIT 20",
  /** Admin panel by state, newest change first, paged by cursor. */
  adminByStatus:
    'SELECT id, name, status, updated_at FROM coffees WHERE status = ? AND updated_at < ? ORDER BY updated_at DESC LIMIT ?',
  /** Admin panel by state and name prefix. */
  adminByNamePrefix:
    'SELECT id, name, status, updated_at FROM coffees WHERE status = ? AND name_key >= ? AND name_key < ? ORDER BY name_key LIMIT ?',
  /** Publication: everything changed since the cursor (updated_at, id). */
  publishChanges: 'SELECT id, updated_at FROM coffees WHERE updated_at >= ? ORDER BY updated_at, id LIMIT ?',
  /** Coffees pointing at one that is being merged (plan 4.9). */
  mergedInto: 'SELECT id FROM coffees WHERE merged_into = ? LIMIT ?',
  /** Cron: rejected coffees past their retention (decision 19). */
  oldRejected: "SELECT id FROM coffees WHERE status = 'rejected' AND updated_at < ? LIMIT ?",
  /** Notices not sent yet. */
  pendingEvents:
    'SELECT id, type, coffee_id, uid, created_at FROM events WHERE notified_at IS NULL AND created_at >= ? ORDER BY created_at LIMIT ?',
  /** Admin: audit log, newest first. */
  auditLog:
    'SELECT id, admin_uid, action, coffee_id, roaster_id, created_at FROM audit_log WHERE created_at < ? ORDER BY created_at DESC LIMIT ?',
  /** A submission's id already taken? (idempotent retry or someone else's id). */
  coffeeOwner: 'SELECT id, created_by, status, merged_into FROM coffees WHERE id = ? LIMIT 1',
  /** The roaster a typed name resolves to (block 4.3): same name_key, approved first. */
  roasterByNameKey:
    "SELECT id, name, name_key, status, merged_into FROM roasters WHERE name_key = ? AND status <> 'merged' ORDER BY status = 'approved' DESC, created_at LIMIT 1",
  /**
   * Which of up to 10 barcodes are taken, with the coffee they point at.
   * Unused slots are NULL (never matches).
   */
  barcodesTaken:
    'SELECT b.barcode, b.coffee_id, c.name, c.status FROM barcodes b JOIN coffees c ON c.id = b.coffee_id WHERE b.barcode IN (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) LIMIT 10',
  /** Reads by primary key. */
  coffeeById: 'SELECT * FROM coffees WHERE id = ? LIMIT 1',
  roasterById: 'SELECT * FROM roasters WHERE id = ? LIMIT 1',
  userByUid: 'SELECT * FROM users WHERE uid = ? LIMIT 1',
  coffeeOrigins: 'SELECT * FROM coffee_origins WHERE coffee_id = ? ORDER BY position LIMIT 10',
  coffeePackages: 'SELECT * FROM coffee_packages WHERE coffee_id = ? ORDER BY position LIMIT 10',
  pendingPhoto: 'SELECT webp FROM pending_photos WHERE coffee_id = ? AND side = ? LIMIT 1',
  stat: 'SELECT key, value FROM stats WHERE key = ? LIMIT 1',
  setting: 'SELECT key, value FROM settings WHERE key = ? LIMIT 1',
  /**
   * Before a report: the coffee's status and whether the user exists or is
   * banned (`banned` is NULL when there is no user row yet). No row = no
   * such coffee. Params: uid, coffee id. 2 rows at most.
   */
  reportCheck:
    'SELECT c.status AS coffee_status, u.banned AS banned FROM coffees c LEFT JOIN users u ON u.uid = ? WHERE c.id = ? LIMIT 1',
  /**
   * Before a proposed change: the coffee's status and author, and whether the
   * user is banned (NULL when there is no user row yet). Params: uid, coffee id.
   */
  suggestionCheck:
    'SELECT c.status AS coffee_status, c.created_by AS created_by, u.banned AS banned ' +
    'FROM coffees c LEFT JOIN users u ON u.uid = ? WHERE c.id = ? LIMIT 1',
  /** Changes a user sent for one coffee: the open one and the rejected ones. Params: coffee id, uid. */
  suggestionsOfUser:
    "SELECT id, changes, status FROM suggestions WHERE coffee_id = ? AND created_by = ? AND status IN ('open', 'rejected') " +
    'ORDER BY created_at DESC LIMIT 20',
} as const;

export type CatalogQuery = keyof typeof CATALOG_QUERIES;
