/**
 * What only coffee-db-admin runs (block 5.6). Same rules as the rest of
 * packages/db: static text with placeholders, every read with a LIMIT and an
 * index (EXPLAIN tests), every write in one batch with its audit row.
 *
 * Lists of ids go in as one JSON parameter (json_each), so approving 50
 * coffees is still one statement per step.
 */
/** A row of the Catalog list: the coffee, its roaster's name and whether it has a front photo. */
const LIST_COLUMNS =
  'c.id, c.name, c.status, c.updated_at, c.name_key, c.has_front_photo, c.discontinued, c.created_at, r.name AS roaster_name ' +
  'FROM coffees c LEFT JOIN roasters r ON r.id = c.roaster_id';

/**
 * The one condition of the Catalog list and its count. Roasters with the text
 * anywhere in their name are found in one pass over the (few) roasters along
 * their name index (every name_key is above ''), not one per coffee.
 * Params: ?1 status, ?2 text in the name or the roaster's name ('' = any), ?3 roaster id or NULL,
 * ?4 text in the name only ('' = any), ?5 country or NULL, ?6 process or NULL, ?7 roast or NULL,
 * ?8 photo 0|1|NULL, ?9 discontinued 0|1|NULL, ?10 decaf 0|1|NULL, ?11 author's uid or NULL.
 */
const LIST_WHERE =
  'c.status = ?1 ' +
  "AND (?2 = '' OR instr(c.name_key, ?2) > 0 OR c.roaster_id IN (SELECT id FROM roasters WHERE name_key > '' AND instr(name_key, ?2) > 0 AND status <> 'merged')) " +
  'AND (?3 IS NULL OR c.roaster_id = ?3) ' +
  "AND (?4 = '' OR instr(c.name_key, ?4) > 0) " +
  'AND (?5 IS NULL AND ?6 IS NULL OR EXISTS (SELECT 1 FROM coffee_origins o WHERE o.coffee_id = c.id ' +
  'AND (?5 IS NULL OR o.country_code = ?5) AND (?6 IS NULL OR o.process = ?6))) ' +
  'AND (?7 IS NULL OR c.roast_level = ?7) AND (?8 IS NULL OR c.has_front_photo = ?8) ' +
  'AND (?9 IS NULL OR c.discontinued = ?9) AND (?10 IS NULL OR c.is_decaf = ?10) AND (?11 IS NULL OR c.created_by = ?11)';

/** A page of the list in one order. Params: those of LIST_WHERE, ?12 ?13 the last row's key and id (NULL = first page), ?14 limit. */
function listPage(column: 'name_key' | 'created_at', direction: 'ASC' | 'DESC'): string {
  const after = direction === 'ASC' ? '>' : '<';
  const order = direction === 'ASC' ? '' : ' DESC';
  return (
    `SELECT ${LIST_COLUMNS} WHERE ${LIST_WHERE} AND (?12 IS NULL OR (c.${column}, c.id) ${after} (?12, ?13)) ` +
    `ORDER BY c.${column}${order}, c.id${order} LIMIT ?14`
  );
}

function auditList(filter: string): string {
  return (
    'SELECT a.id, a.admin_uid, a.action, a.coffee_id, a.roaster_id, a.before, a.after, a.created_at, ' +
    'c.name AS coffee_name, r.name AS roaster_name ' +
    'FROM audit_log a LEFT JOIN coffees c ON c.id = a.coffee_id LEFT JOIN roasters r ON r.id = a.roaster_id ' +
    `WHERE ${filter}(a.created_at, a.id) < (?, ?) AND a.created_at >= ? ORDER BY a.created_at DESC, a.id DESC LIMIT ?`
  );
}

/** A pending roaster with a coffee in the queue (see newRoasters). */
const IS_NEW = "status = 'pending' AND EXISTS (SELECT 1 FROM coffees c WHERE c.roaster_id = roasters.id AND c.status = 'pending')";

/** A row of the Roasters list. */
const ROASTER_COLUMNS = `id, name, name_key, status, country_code, website, coffee_count, photo_permission, ${IS_NEW} AS is_new`;

export const ADMIN_QUERIES = {
  /** When each approved coffee was added, oldest first (Home, block A14). Params: created_at from. */
  approvedAddedSince: "SELECT created_at FROM coffees WHERE status = 'approved' AND created_at >= ? ORDER BY created_at LIMIT 10000",
  /** The queue: pending, oldest first, paged by (created_at, id). Params: after created_at, after id, limit. */
  pendingPage:
    'SELECT c.id, c.name, c.created_by, c.created_at, c.updated_at, c.possible_duplicates, c.offensive_words, r.name AS roaster_name, ' +
    "r.status AS roaster_status FROM coffees c JOIN roasters r ON r.id = c.roaster_id WHERE c.status = 'pending' " +
    'AND (c.created_at, c.id) > (?, ?) ORDER BY c.created_at, c.id LIMIT ?',
  /** The open proposed changes of the queue, same order and params as pendingPage. */
  suggestionsPage:
    'SELECT s.id, s.coffee_id, s.created_by, s.created_at, s.changes, c.name, c.updated_at, s.offensive_words, r.name AS roaster_name, ' +
    "r.status AS roaster_status FROM suggestions s CROSS JOIN coffees c ON c.id = s.coffee_id JOIN roasters r ON r.id = c.roaster_id " +
    "WHERE s.status = 'open' AND (s.created_at, s.id) > (?, ?) ORDER BY s.created_at, s.id LIMIT ?",
  suggestionById: 'SELECT * FROM suggestions WHERE id = ? LIMIT 1',
  /**
   * New roasters: pending ones with a coffee in the queue. Counted, not kept in
   * `stats`: one whose coffees were all rejected or deleted stays pending, but
   * waits for nobody. Reads only the pending roasters (index roasters_pending).
   */
  newRoasters:
    "SELECT COUNT(*) AS value FROM roasters r WHERE r.status = 'pending' " +
    "AND EXISTS (SELECT 1 FROM coffees c WHERE c.roaster_id = r.id AND c.status = 'pending') LIMIT 1",
  /**
   * Roasters A to Z (block 22), merged ones left out, paged by (name_key, id).
   * Params: after name_key, after id, limit.
   */
  roastersPage:
    `SELECT ${ROASTER_COLUMNS} FROM roasters WHERE merged_into IS NULL AND (name_key, id) > (?, ?) ` + 'ORDER BY name_key, id LIMIT ?',
  /** The new ones only, in the same order and with the same params; reads only the pending roasters (index roasters_pending). */
  newRoastersPage: `SELECT ${ROASTER_COLUMNS} FROM roasters INDEXED BY roasters_pending WHERE ${IS_NEW} AND (name_key, id) > (?, ?) ` + 'ORDER BY name_key, id LIMIT ?',
  /**
   * Roasters with the text anywhere in their name (block A8), read along the
   * name index (every name_key is above ''). Params: text, limit.
   */
  roastersWithText:
    `SELECT ${ROASTER_COLUMNS} FROM roasters WHERE name_key > '' AND instr(name_key, ?) > 0 ` +
    'AND merged_into IS NULL ORDER BY name_key LIMIT ?',
  /** A roaster's approved coffees: how many, with a front photo and with an SCA score (block A9). Param: roaster id. */
  roasterCoffeeStats:
    'SELECT COUNT(*) AS total, COALESCE(SUM(has_front_photo), 0) AS with_photo, ' +
    'COALESCE(SUM(sca_score IS NOT NULL), 0) AS with_sca ' +
    "FROM coffees WHERE roaster_id = ? AND status = 'approved' LIMIT 1",
  /** The states a roaster has coffees in. Param: roaster id. */
  roasterCoffeeStates: 'SELECT DISTINCT status FROM coffees WHERE roaster_id = ? LIMIT 5',
  /**
   * Users who sent a coffee or a proposed change, most recent first (block A6),
   * paged by (last_sent_at, uid). Params: before last_sent_at, before uid, limit.
   */
  usersPage:
    'SELECT uid, created_at, last_sent_at, approved_count, pending_count, banned FROM users ' +
    'WHERE last_sent_at IS NOT NULL AND (last_sent_at, uid) < (?, ?) ORDER BY last_sent_at DESC, uid DESC LIMIT ?',
  /** The last coffees and the last proposed changes of a user, and the states they have coffees in. Param of each: uid. */
  userCoffees:
    'SELECT c.id, c.name, c.status, c.created_at, r.name AS roaster_name FROM coffees c JOIN roasters r ON r.id = c.roaster_id ' +
    'WHERE c.created_by = ? ORDER BY c.created_at DESC, c.id DESC LIMIT 10',
  userSuggestions:
    'SELECT s.id, c.name, s.status, s.created_at FROM suggestions s JOIN coffees c ON c.id = s.coffee_id ' +
    'WHERE s.created_by = ? ORDER BY s.created_at DESC, s.id DESC LIMIT 10',
  userCoffeeStates: 'SELECT DISTINCT status FROM coffees WHERE created_by = ? LIMIT 5',
  /** Up to 50 coffees by id, with their roaster's status. Param: JSON array of ids. */
  coffeesByIds:
    'SELECT c.id, c.name, c.status, c.created_by, c.roaster_id, c.updated_at, c.merged_into, c.discontinued, ' +
    'c.has_front_photo, c.has_back_photo, c.dedupe_key, r.status AS roaster_status ' +
    'FROM coffees c JOIN roasters r ON r.id = c.roaster_id WHERE c.id IN (SELECT value FROM json_each(?)) LIMIT 50',
  /** Import check (block 13): which of these ids exist. Param: JSON array of at most 20 ids. */
  importIds: 'SELECT id, name, status, created_via FROM coffees WHERE id IN (SELECT value FROM json_each(?)) LIMIT 20',
  /** Import check: the coffee behind each code. Param: JSON array of codes (20 coffees × 10 at most). */
  importBarcodes:
    'SELECT b.barcode, b.coffee_id, c.name, c.status FROM barcodes b CROSS JOIN coffees c ON c.id = b.coffee_id ' +
    'WHERE b.barcode IN (SELECT value FROM json_each(?)) LIMIT 200',
  /** Import check: the roasters of these name keys, the one a typed name resolves to first. Param: JSON array of keys. */
  importRoasters:
    "SELECT id, name, name_key FROM roasters WHERE name_key IN (SELECT value FROM json_each(?)) AND status <> 'merged' " +
    "ORDER BY status = 'approved' DESC, created_at LIMIT 100",
  /** Import check: exact duplicates by roaster and name. Param: JSON array of dedupe keys. */
  importTwins:
    "SELECT id, name, status, dedupe_key FROM coffees WHERE dedupe_key IN (SELECT value FROM json_each(?)) AND status IN ('pending', 'approved') LIMIT 20",
  /** Pairs the admin said are different coffees (Duplicates). The range is what keeps it on the key. */
  notDuplicates: "SELECT first_id, second_id FROM not_duplicates WHERE first_id > '' LIMIT 5000",
  /** Merged or deleted since the last publication: the published catalog may still have them (Duplicates). */
  goneSincePublish:
    "SELECT id FROM coffees WHERE status IN ('merged', 'deleted') " +
    "AND updated_at >= COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'last_publish_at'), 0) LIMIT 5000",
  /** Those of one coffee. Param: coffee id. */
  notDuplicatesOf: 'SELECT first_id, second_id FROM not_duplicates WHERE first_id = ?1 OR second_id = ?1 LIMIT 500',
  barcodesOfCoffee: 'SELECT barcode FROM barcodes WHERE coffee_id = ? ORDER BY barcode LIMIT 20',
  /** Who holds each of these codes now. Param: JSON array of codes (50 coffees × 10 at most). */
  barcodeOwners: 'SELECT barcode, coffee_id FROM barcodes WHERE barcode IN (SELECT value FROM json_each(?)) ORDER BY barcode LIMIT 500',
  /** Counters by prefix, e.g. every `coffees.<status>`. Params: from, to (exclusive). */
  statsRange: 'SELECT key, value FROM stats WHERE key >= ? AND key < ? ORDER BY key LIMIT 50',
  /** Param: JSON array of keys. */
  metaKeys: 'SELECT key, value, updated_at FROM meta WHERE key IN (SELECT value FROM json_each(?)) LIMIT 20',
  settingKeys: 'SELECT key, value, updated_at FROM settings WHERE key IN (SELECT value FROM json_each(?)) LIMIT 20',
  /** The open reports of one coffee, oldest first. Param: coffee id. */
  openReportsOfCoffee:
    "SELECT id, reason, text, created_at, created_by FROM reports WHERE coffee_id = ? AND +status = 'open' ORDER BY created_at, id LIMIT 20",
  reportById: 'SELECT * FROM reports WHERE id = ? LIMIT 1',
  /** Open reports with their coffee and roaster, oldest first. Params: created_at from, limit. */
  reportsOpenPage:
    'SELECT rp.id, rp.coffee_id, rp.reason, rp.text, rp.created_at, rp.created_by, rp.status, ' +
    'c.name AS coffee_name, c.status AS coffee_status, r.name AS roaster_name ' +
    'FROM reports rp LEFT JOIN coffees c ON c.id = rp.coffee_id LEFT JOIN roasters r ON r.id = c.roaster_id ' +
    "WHERE rp.status = 'open' AND rp.created_at >= ? ORDER BY rp.created_at LIMIT ?",
  /** The resolved ones, newest first. Params: created_at up to, limit. */
  reportsResolvedPage:
    'SELECT rp.id, rp.coffee_id, rp.reason, rp.text, rp.created_at, rp.created_by, rp.status, ' +
    'c.name AS coffee_name, c.status AS coffee_status, r.name AS roaster_name ' +
    'FROM reports rp LEFT JOIN coffees c ON c.id = rp.coffee_id LEFT JOIN roasters r ON r.id = c.roaster_id ' +
    "WHERE rp.status = 'resolved' AND rp.created_at <= ? ORDER BY rp.created_at DESC LIMIT ?",
  /**
   * The audit log with the names of its coffee and roaster, newest first, paged
   * by (created_at, id): a batch writes many rows in the same millisecond.
   * Params: before created_at, before id, created_at from, limit.
   */
  auditPage: auditList(''),
  /** Of one coffee / roaster / admin / kind of action: that value first, then as auditPage. */
  auditOfCoffee: auditList('a.coffee_id = ? AND '),
  auditOfRoaster: auditList('a.roaster_id = ? AND '),
  auditOfAdmin: auditList('a.admin_uid = ? AND '),
  auditOfAction: auditList('a.action = ? AND '),
  /** The Catalog list: every filter at once, in each of its four orders, and how many it finds. */
  coffeeListAz: listPage('name_key', 'ASC'),
  coffeeListZa: listPage('name_key', 'DESC'),
  coffeeListAddedNew: listPage('created_at', 'DESC'),
  coffeeListAddedOld: listPage('created_at', 'ASC'),
  coffeeListCount: `SELECT COUNT(*) AS n FROM coffees c WHERE ${LIST_WHERE} LIMIT 1`,
} as const;

/** Params: the coffee that goes, the one that stays. */
const inheritPhoto = (side: 'front' | 'back') =>
  `UPDATE coffees SET has_${side}_photo = 1, ${side}_photo_of = CASE ` +
  `WHEN EXISTS (SELECT 1 FROM pending_photos WHERE coffee_id = ?1 AND side = '${side}') THEN NULL ` +
  `ELSE (SELECT COALESCE(s.${side}_photo_of, s.id) FROM coffees s WHERE s.id = ?1) END WHERE id = ?2`;

export const ADMIN_WRITES = {
  /** The admin saved the coffee, so the admin has already looked at what the automatic filter found (card 5gjteBLj). Param: id. */
  clearOffensiveWords: 'UPDATE coffees SET offensive_words = NULL WHERE id = ?1',
  /**
   * Stops the whole batch (and undoes it) unless the statement just before
   * changed exactly ?1 rows: the optimistic lock of If-Match, or "all 50
   * were still pending". Its error says `malformed JSON` (isAbortedByAssert).
   */
  assertChanges: "SELECT CASE WHEN changes() <> ?1 THEN json('conflict') END AS ok",
  /**
   * New status for one or many coffees, only from the allowed ones and, for
   * one coffee, only if it is still the version the admin saw. Params: JSON
   * ids, status, admin uid, now, JSON allowed statuses, expected updated_at or NULL.
   */
  setStatus:
    'UPDATE coffees SET status = ?2, reviewed_by = ?3, reviewed_at = ?4, updated_at = ?4 ' +
    'WHERE id IN (SELECT value FROM json_each(?1)) AND status IN (SELECT value FROM json_each(?5)) AND (?6 IS NULL OR updated_at = ?6)',
  /** Why it was rejected (block A13). Params: id, reason, note. */
  setRejectReason: 'UPDATE coffees SET reject_reason = ?2, reject_note = ?3 WHERE id = ?1',
  /** Params: JSON ids. */
  clearRejectReason: 'UPDATE coffees SET reject_reason = NULL, reject_note = NULL WHERE id IN (SELECT value FROM json_each(?1))',
  /** Batch edit (block A5). Params: JSON ids, 0|1, now. */
  setDiscontinued:
    "UPDATE coffees SET discontinued = ?2, updated_at = ?3 WHERE id IN (SELECT value FROM json_each(?1)) AND status <> 'merged'",
  /**
   * Coffees moved to another roaster, each with its own name key (it depends
   * on the roaster): one statement, as 50 would pass the query limit.
   * Params: JSON [{id, nameKey, dedupeKey}], roaster id, now.
   */
  moveCoffeesToRoaster:
    "UPDATE coffees SET roaster_id = ?2, name_key = json_extract(j.value, '$.nameKey'), " +
    "dedupe_key = json_extract(j.value, '$.dedupeKey'), updated_at = ?3 " +
    "FROM json_each(?1) j WHERE coffees.id = json_extract(j.value, '$.id') AND coffees.status <> 'merged'",
  /** Several roasters' counts at once. Params: JSON {"roaster id": delta}, now. */
  roasterCoffeeDeltas:
    'UPDATE roasters SET coffee_count = max(coffee_count + j.value, 0), updated_at = ?2 ' +
    'FROM json_each(?1) j WHERE roasters.id = j.key',
  /**
   * Authors of pending coffees that leave the queue: that many fewer
   * pending each, and as many more approved when approving. Params: JSON
   * {"uid": count}, 1 when approving (0 otherwise).
   */
  releasePending:
    'UPDATE users SET pending_count = max(pending_count - j.value, 0), approved_count = approved_count + ?2 * j.value ' +
    'FROM json_each(?1) j WHERE users.uid = j.key',
  /** Approving a coffee approves its pending roaster. Params: JSON ids, now. */
  approveRoastersOf:
    "UPDATE roasters SET status = 'approved', updated_at = ?2 WHERE status = 'pending' " +
    'AND id IN (SELECT roaster_id FROM coffees WHERE id IN (SELECT value FROM json_each(?1)))',
  /** Rejecting and deleting free the barcodes. Param: JSON ids. */
  deleteBarcodesOf: 'DELETE FROM barcodes WHERE coffee_id IN (SELECT value FROM json_each(?1))',
  /** Restoring takes back the codes nobody took meanwhile. Param: JSON {"code": coffee id}. */
  insertBarcodesIgnore: 'INSERT OR IGNORE INTO barcodes (barcode, coffee_id) SELECT j.key, j.value FROM json_each(?1) j',
  /**
   * Counters up or down in one statement, never below zero (block 7
   * recounts if they drift). Params: JSON {"key": delta}, now.
   */
  changeStats:
    'INSERT INTO stats (key, value, updated_at) SELECT j.key, max(j.value, 0), ?2 FROM json_each(?1) j WHERE j.value <> 0 ' +
    'ON CONFLICT (key) DO UPDATE SET value = max(stats.value + (SELECT k.value FROM json_each(?1) k WHERE k.key = excluded.key), 0), ' +
    'updated_at = excluded.updated_at',
  /** One notice per coffee for its author (outbox, plan 4.5). Params: JSON [{id, type, coffee}], now. */
  insertEvents:
    "INSERT INTO events (id, type, coffee_id, uid, created_at) SELECT json_extract(j.value, '$.id'), json_extract(j.value, '$.type'), " +
    "c.id, c.created_by, ?2 FROM json_each(?1) j JOIN coffees c ON c.id = json_extract(j.value, '$.coffee')",
  /** Audit rows (decision 19). Params: JSON [{id, action, coffee, roaster, before, after}], admin uid, now. */
  insertAudits:
    'INSERT INTO audit_log (id, admin_uid, action, coffee_id, roaster_id, before, after, created_at) ' +
    "SELECT json_extract(j.value, '$.id'), ?2, json_extract(j.value, '$.action'), json_extract(j.value, '$.coffee'), " +
    "json_extract(j.value, '$.roaster'), json_extract(j.value, '$.before'), json_extract(j.value, '$.after'), ?3 FROM json_each(?1) j",
  /**
   * A coffee made by the admin, already approved (block 5.6). Params: id,
   * name, roaster_id, description, product_url, edition, limited_edition,
   * discontinued, composition, importer, roast_level, best_for, species,
   * arabica_percent, is_decaf, decaf_method, is_specialty, sca_score,
   * roaster_notes, certifications, name_key, dedupe_key, admin uid, now.
   */
  insertApprovedCoffee:
    'INSERT INTO coffees (id, name, roaster_id, description, product_url, edition, limited_edition, discontinued, composition, ' +
    'importer, roast_level, best_for, species, arabica_percent, is_decaf, decaf_method, is_specialty, sca_score, roaster_notes, ' +
    'certifications, name_key, dedupe_key, status, created_by, created_via, created_at, updated_at, reviewed_by, reviewed_at) ' +
    'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ' +
    "'approved', NULL, ?25, ?24, ?24, ?23, ?24)",
  /** Editing (If-Match). Params: id, the same 21 fields as insertApprovedCoffee (name … dedupe_key), now, expected updated_at. */
  updateCoffee:
    'UPDATE coffees SET name = ?2, roaster_id = ?3, description = ?4, product_url = ?5, edition = ?6, limited_edition = ?7, ' +
    'discontinued = ?8, composition = ?9, importer = ?10, roast_level = ?11, best_for = ?12, species = ?13, arabica_percent = ?14, ' +
    'is_decaf = ?15, decaf_method = ?16, is_specialty = ?17, sca_score = ?18, roaster_notes = ?19, certifications = ?20, ' +
    'name_key = ?21, dedupe_key = ?22, updated_at = ?23 WHERE id = ?1 AND updated_at = ?24',
  deleteOrigins: 'DELETE FROM coffee_origins WHERE coffee_id = ?1',
  deletePackages: 'DELETE FROM coffee_packages WHERE coffee_id = ?1',
  /** Params: coffee id, now, expected updated_at. */
  touchCoffee: 'UPDATE coffees SET updated_at = ?2 WHERE id = ?1 AND updated_at = ?3',
  /** Params: coffee id, into, admin uid, now, expected updated_at. */
  mergeCoffee:
    "UPDATE coffees SET status = 'merged', merged_into = ?2, reviewed_by = ?3, reviewed_at = ?4, updated_at = ?4 " +
    "WHERE id = ?1 AND updated_at = ?5 AND status IN ('pending', 'approved')",
  /** Coffees merged into the one being merged now follow it (plan 4.9). Params: from, to, now. */
  repointMergedCoffees: 'UPDATE coffees SET merged_into = ?2, updated_at = ?3 WHERE merged_into = ?1',
  /** Params: from coffee, to coffee. */
  moveBarcodes: 'UPDATE barcodes SET coffee_id = ?2 WHERE coffee_id = ?1',
  /** Params: roaster id, delta, now. */
  roasterCoffeeDelta: 'UPDATE roasters SET coffee_count = max(coffee_count + ?2, 0), updated_at = ?3 WHERE id = ?1',
  /** Params: id, name, name_key, now. */
  insertApprovedRoaster:
    "INSERT INTO roasters (id, name, name_key, status, coffee_count, created_at, updated_at) VALUES (?1, ?2, ?3, 'approved', 0, ?4, ?4)",
  /** Params: id, name, name_key, country_code, website, photo_permission, photo_permission_at, now, expected updated_at. */
  updateRoaster:
    'UPDATE roasters SET name = ?2, name_key = ?3, country_code = ?4, website = ?5, photo_permission = ?6, photo_permission_at = ?7, ' +
    "updated_at = ?8 WHERE id = ?1 AND updated_at = ?9 AND status <> 'merged'",
  /*
   * Deleting a roaster with all its coffees, for good. These run in this order
   * in one batch(), the counters first: they read the rows that are about to
   * go. Params of each: roaster id, and now where it says ?2.
   */
  /** Open reports leave with their coffee. */
  uncountRoasterReports:
    'UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees c JOIN reports r ON r.coffee_id = c.id ' +
    "WHERE c.roaster_id = ?1 AND r.status = 'open'), 0), updated_at = ?2 WHERE key = 'reports.open'",
  /** And the open changes proposed to them. */
  uncountRoasterSuggestions:
    'UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees c JOIN suggestions s ON s.coffee_id = c.id ' +
    "WHERE c.roaster_id = ?1 AND s.status = 'open'), 0), updated_at = ?2 WHERE key = 'suggestions.open'",
  /** Its pending coffees no longer count against their authors. */
  releaseRoasterPending:
    'UPDATE users SET pending_count = max(pending_count - (SELECT count(*) FROM coffees c WHERE c.roaster_id = ?1 ' +
    "AND c.status = 'pending' AND c.created_by = users.uid), 0) " +
    "WHERE uid IN (SELECT created_by FROM coffees WHERE roaster_id = ?1 AND status = 'pending')",
  /** Other roasters' coffees merged into one of these stay, as deleted: what they pointed at is gone. */
  countOrphanedMerges:
    "INSERT INTO stats (key, value, updated_at) SELECT 'coffees.deleted', count(*), ?2 FROM coffees c JOIN coffees m ON m.merged_into = c.id " +
    'WHERE c.roaster_id = ?1 AND m.roaster_id <> ?1 ON CONFLICT (key) DO UPDATE SET value = stats.value + excluded.value, updated_at = excluded.updated_at',
  uncountOrphanedMerges:
    'UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees c JOIN coffees m ON m.merged_into = c.id ' +
    "WHERE c.roaster_id = ?1 AND m.roaster_id <> ?1), 0), updated_at = ?2 WHERE key = 'coffees.merged'",
  orphanMerges:
    "UPDATE coffees SET status = 'deleted', merged_into = NULL, updated_at = ?2 " +
    'WHERE merged_into IN (SELECT id FROM coffees WHERE roaster_id = ?1) AND roaster_id <> ?1',
  uncountAllRoasterCoffees:
    'UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees WHERE roaster_id = ?1 AND status = substr(stats.key, 9)), 0), updated_at = ?2 ' +
    "WHERE key IN ('coffees.pending', 'coffees.approved', 'coffees.rejected', 'coffees.merged', 'coffees.deleted')",
  /** Origins, packages, barcodes, photos, reports, suggestions and events go with them (cascade). */
  deleteRoasterCoffees: 'DELETE FROM coffees WHERE roaster_id = ?1',
  /** Roasters merged into it have no coffees: only their old name is left. */
  deleteMergedRoasters: 'DELETE FROM roasters WHERE merged_into = ?1',
  /** The last one, If-Match. Params: id, expected updated_at. */
  deleteRoaster: "DELETE FROM roasters WHERE id = ?1 AND updated_at = ?2 AND status <> 'merged'",
  /*
   * Deleting one coffee for good, in this order in one batch(), the counters
   * first. Params of each: coffee id, and now where it says ?2.
   */
  uncountCoffeeReports:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM reports WHERE coffee_id = ?1 AND status = 'open'), 0), updated_at = ?2 WHERE key = 'reports.open'",
  uncountCoffeeSuggestions:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM suggestions WHERE coffee_id = ?1 AND status = 'open'), 0), updated_at = ?2 WHERE key = 'suggestions.open'",
  /** The coffees merged into it stay, as deleted: what they pointed at is gone. */
  countMergedInto:
    "INSERT INTO stats (key, value, updated_at) SELECT 'coffees.deleted', count(*), ?2 FROM coffees WHERE merged_into = ?1 " +
    'ON CONFLICT (key) DO UPDATE SET value = stats.value + excluded.value, updated_at = excluded.updated_at',
  uncountMergedInto:
    "UPDATE stats SET value = max(value - (SELECT count(*) FROM coffees WHERE merged_into = ?1), 0), updated_at = ?2 WHERE key = 'coffees.merged'",
  orphanMergedInto: "UPDATE coffees SET status = 'deleted', merged_into = NULL, updated_at = ?2 WHERE merged_into = ?1",
  /** The last one, If-Match; its parts, reports and the rest go with it (cascade). Params: id, expected updated_at. */
  eraseCoffee: "DELETE FROM coffees WHERE id = ?1 AND updated_at = ?2 AND status = 'deleted'",
  /** Params: id, into, now, expected updated_at. */
  mergeRoaster:
    "UPDATE roasters SET status = 'merged', merged_into = ?2, coffee_count = 0, updated_at = ?3 WHERE id = ?1 AND updated_at = ?4 AND status <> 'merged'",
  /** A pending roaster that takes the coffees of an approved one. Params: id, now. */
  approveRoaster: "UPDATE roasters SET status = 'approved', updated_at = ?2 WHERE id = ?1 AND status = 'pending'",
  /** Every coffee of a merged roaster moves (its dedupe key too). Params: from, to, now. */
  moveRoasterCoffees: "UPDATE coffees SET roaster_id = ?2, dedupe_key = ?2 || '|' || name_key, updated_at = ?3 WHERE roaster_id = ?1",
  /** Params: from, to, now. */
  repointMergedRoasters: 'UPDATE roasters SET merged_into = ?2, updated_at = ?3 WHERE merged_into = ?1',
  /** Params: uid, 0|1, now (the row may not exist yet). */
  setBanned:
    'INSERT INTO users (uid, created_at, banned) VALUES (?1, ?3, ?2) ON CONFLICT (uid) DO UPDATE SET banned = excluded.banned',
  /** Params: id, `applied` or `rejected`, admin uid, now. */
  closeSuggestion:
    "UPDATE suggestions SET status = ?2, reviewed_by = ?3, reviewed_at = ?4, updated_at = ?4 WHERE id = ?1 AND status = 'open'",
  /** Params: the lower coffee id, the higher one, now. */
  addNotDuplicate: 'INSERT OR IGNORE INTO not_duplicates (first_id, second_id, created_at) VALUES (?1, ?2, ?3)',
  /** Params: the lower coffee id, the higher one. */
  removeNotDuplicate: 'DELETE FROM not_duplicates WHERE first_id = ?1 AND second_id = ?2',
  resolveReport: "UPDATE reports SET status = 'resolved' WHERE id = ?1 AND status = 'open'",
  /** Params: coffee id, side, bytes. */
  putPendingPhoto:
    'INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?1, ?2, ?3) ON CONFLICT (coffee_id, side) DO UPDATE SET webp = excluded.webp',
  /** Params: coffee id, side, now, expected updated_at. */
  markPhoto:
    "UPDATE coffees SET has_front_photo = CASE WHEN ?2 = 'front' THEN 1 ELSE has_front_photo END, " +
    "has_back_photo = CASE WHEN ?2 = 'back' THEN 1 ELSE has_back_photo END, " +
    "front_photo_of = CASE WHEN ?2 = 'front' THEN NULL ELSE front_photo_of END, " +
    "back_photo_of = CASE WHEN ?2 = 'back' THEN NULL ELSE back_photo_of END, updated_at = ?3 WHERE id = ?1 AND updated_at = ?4",
  /** Params: coffee id, side, now, expected updated_at. The publication drops the published photo (block A10). */
  unmarkPhoto:
    "UPDATE coffees SET has_front_photo = CASE WHEN ?2 = 'front' THEN 0 ELSE has_front_photo END, " +
    "has_back_photo = CASE WHEN ?2 = 'back' THEN 0 ELSE has_back_photo END, " +
    "front_photo_of = CASE WHEN ?2 = 'front' THEN NULL ELSE front_photo_of END, " +
    "back_photo_of = CASE WHEN ?2 = 'back' THEN NULL ELSE back_photo_of END, updated_at = ?3 " +
    "WHERE id = ?1 AND updated_at = ?4 AND status IN ('pending', 'approved')",
  /**
   * A merge where the coffee that stays takes a photo of the other one. A
   * photo not published yet is moved (movePendingPhoto, after deleting the
   * one it replaces); of a published one only its owner is noted, as the
   * photo lives in coffee-db-assets.
   */
  inheritFrontPhoto: inheritPhoto('front'),
  inheritBackPhoto: inheritPhoto('back'),
  /** Params: from coffee, to coffee, side. */
  movePendingPhoto: 'UPDATE pending_photos SET coffee_id = ?2 WHERE coffee_id = ?1 AND side = ?3',
  /** Params: coffee id, side. */
  deletePendingPhoto: 'DELETE FROM pending_photos WHERE coffee_id = ?1 AND side = ?2',
} as const;

/** The batch stopped at an assertChanges: someone changed the row first (409). */
export function isAbortedByAssert(error: unknown): boolean {
  return error instanceof Error && /malformed JSON/i.test(error.message);
}
