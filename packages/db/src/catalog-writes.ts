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
  /**
   * Deleting an account (block 5.5, decision 22): the foreign keys set
   * `created_by` to NULL on their coffees and reports and drop their events,
   * all in this one statement. Their coffees stay, with no author.
   */
  deleteUser: 'DELETE FROM users WHERE uid = ?',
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
  /**
   * Several counters up in one statement. Params: JSON object
   * {"key": positive delta}, now. Negative deltas use bumpStat.
   */
  bumpStats:
    'INSERT INTO stats (key, value, updated_at) SELECT j.key, j.value, ?2 FROM json_each(?1) j WHERE j.value > 0 ' +
    'ON CONFLICT (key) DO UPDATE SET value = stats.value + excluded.value, updated_at = excluded.updated_at',
  /** The cron publishes when this moved (block 7.1). Params: now as text, now. */
  touchLastChange:
    "INSERT INTO meta (key, value, updated_at) VALUES ('last_change_at', ?, ?) " +
    'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  /** Outbox (plan 4.5), in the same batch as its action. Params: id, type, coffee id, uid, now. */
  insertEvent: 'INSERT INTO events (id, type, coffee_id, uid, created_at) VALUES (?, ?, ?, ?, ?)',
  /** A roaster typed by a user, pending until the admin approves it. Params: id, name, name_key, now. */
  insertPendingRoaster:
    "INSERT INTO roasters (id, name, name_key, status, coffee_count, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', 1, ?4, ?4)",
  /** Params: now, roaster id. */
  countRoasterCoffee: 'UPDATE roasters SET coffee_count = coffee_count + 1, updated_at = ?1 WHERE id = ?2',
  /**
   * A submitted coffee (block 5.4). The control fields are set here, never
   * by the client. Params, in order: id, name, roaster_id, description,
   * product_url, has_front_photo, has_back_photo, edition, limited_edition,
   * discontinued, composition, importer, roast_level, best_for, species,
   * arabica_percent, is_decaf, decaf_method, is_specialty, sca_score,
   * roaster_notes, certifications, created_by, created_via, now,
   * possible_duplicates, name_key, dedupe_key.
   */
  insertSubmittedCoffee:
    'INSERT INTO coffees (id, name, roaster_id, description, product_url, has_front_photo, has_back_photo, edition, ' +
    'limited_edition, discontinued, composition, importer, roast_level, best_for, species, arabica_percent, is_decaf, ' +
    'decaf_method, is_specialty, sca_score, roaster_notes, certifications, status, created_by, created_via, created_at, ' +
    'updated_at, possible_duplicates, name_key, dedupe_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ' +
    "?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, 'pending', ?23, ?24, ?25, ?25, ?26, ?27, ?28)",
  /** All components in one statement. Params: coffee id, JSON array of origins (camelCase, as validated). */
  insertOrigins:
    'INSERT INTO coffee_origins (coffee_id, position, country_code, region, producer, washing_station, altitude_min, ' +
    'altitude_max, varieties, harvest, process, process_detail, percent) SELECT ?1, j.key, ' +
    "json_extract(j.value, '$.countryCode'), json_extract(j.value, '$.region'), json_extract(j.value, '$.producer'), " +
    "json_extract(j.value, '$.washingStation'), json_extract(j.value, '$.altitudeMin'), " +
    "json_extract(j.value, '$.altitudeMax'), coalesce(json_extract(j.value, '$.varieties'), '[]'), " +
    "json_extract(j.value, '$.harvest'), json_extract(j.value, '$.process'), " +
    "json_extract(j.value, '$.processDetail'), json_extract(j.value, '$.percent') FROM json_each(?2) j",
  /** All formats in one statement. Params: coffee id, JSON array of packages. */
  insertPackages:
    'INSERT INTO coffee_packages (coffee_id, position, weight_g, form, barcode) SELECT ?1, j.key, ' +
    "json_extract(j.value, '$.weightG'), json_extract(j.value, '$.form'), json_extract(j.value, '$.barcode') " +
    'FROM json_each(?2) j',
  /** Catalog barcodes (valid GTIN, not starting with 2). Params: coffee id, JSON array of codes. */
  insertBarcodes: 'INSERT INTO barcodes (barcode, coffee_id) SELECT j.value, ?1 FROM json_each(?2) j',
  /** Params: coffee id, side, bytes. */
  insertPendingPhoto: 'INSERT INTO pending_photos (coffee_id, side, webp) VALUES (?, ?, ?)',
  /**
   * The user's counters for one more submission; the CHECKs of `users`
   * (30 pending, 20 a day) stop it inside the same batch. Params: day key, now, uid.
   */
  countSubmission:
    'UPDATE users SET pending_count = pending_count + 1, ' +
    'day_count = CASE WHEN day_key = ?1 THEN day_count + 1 ELSE 1 END, day_key = ?1, last_submit_at = ?2, last_sent_at = ?2 WHERE uid = ?3',
  /** Params: id, coffee id, uid, JSON changes, JSON base, now, JSON offensive words (or null). */
  insertSuggestion:
    'INSERT INTO suggestions (id, coffee_id, created_by, changes, base, created_at, updated_at, offensive_words) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)',
  /** What the automatic filter found in a coffee a user sent or changed (card 5gjteBLj). Params: id, JSON list (or null). */
  setOffensiveWords: 'UPDATE coffees SET offensive_words = ?2 WHERE id = ?1',
  /** A new change takes the place of the open one, or the user took it back. Param: id. */
  deleteOpenSuggestion: "DELETE FROM suggestions WHERE id = ? AND status = 'open'",
  /** The 21st of a UTC day breaks the CHECK and undoes the batch. Params: day, uid, now. */
  countSuggestion:
    'UPDATE users SET suggestion_count = CASE WHEN suggestion_day = ?1 THEN suggestion_count + 1 ELSE 1 END, ' +
    'suggestion_day = ?1, last_sent_at = ?3 WHERE uid = ?2',
} as const;

export type CatalogWrite = keyof typeof CATALOG_WRITES;
